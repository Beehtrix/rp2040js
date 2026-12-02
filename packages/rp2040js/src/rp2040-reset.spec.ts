// RP2040.reset()이 QSPI·XIP 경로의 주변장치와 flash 휘발성 상태를 리셋값으로 돌리는지 확인한다.
// 근거: 데이터시트 SSI 레지스터 표, 표 329~336(IO_QSPI CTRL), 표 350~356(PADS_QSPI), 표 156(XIP CTRL).
// flash 칩의 데이터와 비휘발 상태 레지스터 비트는 리셋으로 바뀌지 않는다.
import { describe, expect, it } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import { RP2040 } from './rp2040.js';

const SSI_BASE = 0x18000000;
const SSI_CTRLR0 = SSI_BASE + 0x00;
const SSI_CTRLR1 = SSI_BASE + 0x04;
const SSI_SSIENR = SSI_BASE + 0x08;
const SSI_SER = SSI_BASE + 0x10;
const SSI_BAUDR = SSI_BASE + 0x14;
const SSI_RXFLR = SSI_BASE + 0x24;
const SSI_SR = SSI_BASE + 0x28;
const SSI_DR0 = SSI_BASE + 0x60;
const SSI_RX_SAMPLE_DLY = SSI_BASE + 0xf0;
const SSI_SPI_CTRLR0 = SSI_BASE + 0xf4;
const SSI_TXD_DRIVE_EDGE = SSI_BASE + 0xf8;

const IO_QSPI_SS_CTRL = 0x4001800c;
const IO_QSPI_SD0_CTRL = 0x40018014;
const PADS_QSPI_VOLTAGE_SELECT = 0x40020000;
const PADS_QSPI_SCLK = 0x40020004;
const PADS_QSPI_SD0 = 0x40020008;
const PADS_QSPI_SS = 0x40020018;
const XIP_CTRL = 0x14000000;

const CMD_PAGE_PROGRAM = 0x02;
const CMD_WRSR = 0x01;
const CMD_RDSR1 = 0x05;
const CMD_RDSR2 = 0x35;
const CMD_WREN = 0x06;
const OUTOVER_LOW = 2 << 8;
const OUTOVER_HIGH = 3 << 8;
const STATUS_WEL = 1 << 1;
const STATUS2_QE = 1 << 1;

/** 가상 시계를 직접 진행하는 칩을 만든다. */
function createRP2040() {
  return new RP2040(new MockClock());
}

/** bootrom처럼 8비트 프레임으로 SSI를 켜고 OUTOVER로 CS를 내려 명령 바이트를 보낸다. CS는 내린 채 둔다. */
function sendWithCsLow(rp2040: RP2040, bytes: number[]) {
  rp2040.writeUint32(SSI_SSIENR, 0);
  rp2040.writeUint32(SSI_CTRLR0, 7 << 16);
  rp2040.writeUint32(SSI_SSIENR, 1);
  rp2040.writeUint32(IO_QSPI_SS_CTRL, OUTOVER_LOW);
  const response: number[] = [];
  for (const byte of bytes) {
    rp2040.writeUint32(SSI_DR0, byte);
    rp2040.readUint32(SSI_SR);
    response.push(rp2040.readUint32(SSI_DR0));
  }
  return response;
}

/** CS를 내리고 명령을 보낸 뒤 CS를 올려 명령을 확정한다. */
function command(rp2040: RP2040, bytes: number[]) {
  const response = sendWithCsLow(rp2040, bytes);
  rp2040.writeUint32(IO_QSPI_SS_CTRL, OUTOVER_HIGH);
  return response;
}

// SSI 레지스터는 리셋값으로 돌아가고 수신 FIFO와 CS 구간도 끝난다.
describe('RP2040.reset(): SSI', () => {
  it('SSI 레지스터를 리셋값으로 돌리고 수신 FIFO를 비운다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SSI_CTRLR0, 0x001f0300);
    rp2040.writeUint32(SSI_CTRLR1, 0x1234);
    rp2040.writeUint32(SSI_BAUDR, 4);
    rp2040.writeUint32(SSI_SER, 1);
    rp2040.writeUint32(SSI_RX_SAMPLE_DLY, 1);
    rp2040.writeUint32(SSI_SPI_CTRLR0, 0xeb001234);
    rp2040.writeUint32(SSI_TXD_DRIVE_EDGE, 2);
    rp2040.writeUint32(SSI_SSIENR, 1);
    rp2040.writeUint32(SSI_DR0, 0);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(1);
    rp2040.reset();
    expect(rp2040.readUint32(SSI_CTRLR0)).toBe(0);
    expect(rp2040.readUint32(SSI_CTRLR1)).toBe(0);
    expect(rp2040.readUint32(SSI_SSIENR)).toBe(0);
    expect(rp2040.readUint32(SSI_SER)).toBe(0);
    expect(rp2040.readUint32(SSI_BAUDR)).toBe(0);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(0);
    expect(rp2040.readUint32(SSI_RX_SAMPLE_DLY)).toBe(0);
    expect(rp2040.readUint32(SSI_TXD_DRIVE_EDGE)).toBe(0);
  });

  it('리셋 뒤 SSI를 켜도 첫 프레임 전에는 CS가 내려가지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(IO_QSPI_SS_CTRL, 0);
    rp2040.writeUint32(SSI_SER, 1);
    rp2040.writeUint32(SSI_SSIENR, 1);
    rp2040.writeUint32(SSI_DR0, 0); // CS 구간 시작
    rp2040.reset();
    rp2040.writeUint32(IO_QSPI_SS_CTRL, 0);
    rp2040.writeUint32(SSI_SER, 1);
    rp2040.writeUint32(SSI_SSIENR, 1);
    expect(rp2040.ioQspi.ssPadHigh).toBe(true);
  });

  it('SPI_CTRLR0의 리셋값은 XIP_CMD 0x03이다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(SSI_SPI_CTRLR0)).toBe(0x03000000);
    rp2040.writeUint32(SSI_SPI_CTRLR0, 0xeb001234);
    rp2040.reset();
    expect(rp2040.readUint32(SSI_SPI_CTRLR0)).toBe(0x03000000);
  });
});

// QSPI 핀 설정과 XIP 캐시 제어를 리셋값으로 돌린다. SS pad는 pull-up으로 돌아간다.
describe('RP2040.reset(): IO_QSPI·PADS_QSPI·XIP_CTRL', () => {
  it('IO_QSPI CTRL을 리셋값 0x1f(FUNCSEL NULL)로 돌려 SS pad가 pull-up으로 high다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(IO_QSPI_SS_CTRL, OUTOVER_LOW);
    rp2040.writeUint32(IO_QSPI_SD0_CTRL, 0);
    rp2040.reset();
    expect(rp2040.readUint32(IO_QSPI_SS_CTRL)).toBe(0x1f);
    expect(rp2040.readUint32(IO_QSPI_SD0_CTRL)).toBe(0x1f);
    expect(rp2040.ioQspi.ssPadHigh).toBe(true);
  });

  it('PADS_QSPI 레지스터를 리셋값으로 돌린다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(PADS_QSPI_VOLTAGE_SELECT, 1);
    rp2040.writeUint32(PADS_QSPI_SCLK, 0);
    rp2040.writeUint32(PADS_QSPI_SD0, 0);
    // SS를 pull-down으로 바꾸면 입력이 low가 된다
    rp2040.writeUint32(PADS_QSPI_SS, 0x56);
    expect(rp2040.qspi[1].inputValue).toBe(false);
    rp2040.reset();
    expect(rp2040.readUint32(PADS_QSPI_VOLTAGE_SELECT)).toBe(0);
    expect(rp2040.readUint32(PADS_QSPI_SCLK)).toBe(0x56);
    expect(rp2040.readUint32(PADS_QSPI_SD0)).toBe(0x52);
    expect(rp2040.readUint32(PADS_QSPI_SS)).toBe(0x5a);
    expect(rp2040.qspi[1].inputValue).toBe(true);
  });

  it('XIP_CTRL CTRL을 리셋값 0x3으로 돌린다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(XIP_CTRL, 0);
    rp2040.reset();
    expect(rp2040.readUint32(XIP_CTRL)).toBe(0x3);
  });
});

// flash 칩은 휘발성 상태(WEL, 받던 명령)만 지운다. 데이터와 비휘발 상태 비트는 그대로다.
describe('RP2040.reset(): flash', () => {
  it('reset()과 loadBootrom()은 flash 데이터를 지우지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.flash.set([0x12, 0x34], 0x100);
    rp2040.reset();
    rp2040.loadBootrom(new Uint32Array([0x20041000, 0x101]));
    expect(Array.from(rp2040.flash.subarray(0x100, 0x102))).toEqual([0x12, 0x34]);
  });

  it('상태 레지스터 2의 비휘발 QE 비트는 리셋 뒤에도 남는다', () => {
    const rp2040 = createRP2040();
    command(rp2040, [CMD_WREN]);
    command(rp2040, [CMD_WRSR, 0x00, 0x00]); // QE를 끈다
    rp2040.reset();
    expect(command(rp2040, [CMD_RDSR2, 0])[1] & STATUS2_QE).toBe(0);
  });

  it('CS가 내려간 구간에서 받던 WREN은 리셋으로 버려져 WEL이 켜지지 않는다', () => {
    const rp2040 = createRP2040();
    sendWithCsLow(rp2040, [CMD_WREN]);
    rp2040.reset();
    expect(command(rp2040, [CMD_RDSR1, 0])[1] & STATUS_WEL).toBe(0);
    // 남아 있던 WREN이 앞 명령의 CS 상승에서 확정되지 않았는지 다시 읽어 본다
    expect(command(rp2040, [CMD_RDSR1, 0])[1] & STATUS_WEL).toBe(0);
  });

  it('생성 직후 flash는 지운 상태(0xff)다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.flash[0]).toBe(0xff);
    expect(rp2040.flash[rp2040.flash.length - 1]).toBe(0xff);
  });

  it('WEL을 지운다', () => {
    const rp2040 = createRP2040();
    command(rp2040, [CMD_WREN]);
    expect(command(rp2040, [CMD_RDSR1, 0])[1] & STATUS_WEL).toBe(STATUS_WEL);
    rp2040.reset();
    expect(command(rp2040, [CMD_RDSR1, 0])[1] & STATUS_WEL).toBe(0);
  });

  it('CS를 내린 채 받던 page program은 리셋으로 버려지고 flash를 바꾸지 않는다', () => {
    const rp2040 = createRP2040();
    command(rp2040, [CMD_WREN]);
    sendWithCsLow(rp2040, [CMD_PAGE_PROGRAM, 0x00, 0x02, 0x00, 0x00]);
    rp2040.reset();
    // 리셋 뒤 CS를 다시 내렸다 올려도 이전 명령은 확정되지 않는다
    command(rp2040, [CMD_RDSR1, 0]);
    expect(rp2040.flash[0x200]).toBe(0xff);
  });
});
