import { describe, expect, it } from 'vitest';
import { RP2040 } from '../rp2040.js';

// 주소는 모두 공개 메모리 맵 기준이다. 펌웨어(bootrom)가 flash를 쓰는 순서를 그대로 따른다.
const SSI_BASE = 0x18000000;
const SSI_CTRLR0 = SSI_BASE + 0x00;
const SSI_SSIENR = SSI_BASE + 0x08;
const SSI_SER = SSI_BASE + 0x10;
const SSI_TXFLR = SSI_BASE + 0x20;
const SSI_RXFLR = SSI_BASE + 0x24;
const SSI_SR = SSI_BASE + 0x28;
const SSI_DR0 = SSI_BASE + 0x60;
const SR_RFNE = 1 << 3;

const IO_QSPI_SS_STATUS = 0x40018008;
const IO_QSPI_SS_CTRL = 0x4001800c;
const IO_QSPI_SCLK_CTRL = 0x40018004;
const OUTOVER_LOW = 2 << 8;
const OUTOVER_HIGH = 3 << 8;
const STATUS_INFROMPAD = 1 << 17;
const STATUS_OUTTOPAD = 1 << 9;

const XIP_BASE = 0x10000000;

const CMD_WRSR = 0x01;
const CMD_READ_DATA = 0x03;
const CMD_PAGE_PROGRAM = 0x02;
const CMD_WRDI = 0x04;
const CMD_RDSR1 = 0x05;
const CMD_WREN = 0x06;
const CMD_SECTOR_ERASE = 0x20;
const CMD_RDSR2 = 0x35;
const CMD_BLOCK_ERASE_32K = 0x52;
const CMD_CHIP_ERASE_60 = 0x60;
const CMD_BLOCK_ERASE_64K = 0xd8;
const CMD_CHIP_ERASE_C7 = 0xc7;

const STATUS_WEL = 1 << 1;
const STATUS_WIP = 1 << 0;

function addressBytes(address: number) {
  return [(address >>> 16) & 0xff, (address >>> 8) & 0xff, address & 0xff];
}

/** bootrom의 flash_put_get 준비 순서: 8비트 프레임, TX·RX 모드로 SSI를 켠다. */
function setupSsi(rp2040: RP2040) {
  rp2040.writeUint32(IO_QSPI_SS_CTRL, 0); // FUNCSEL=0(xip_ss_n)
  rp2040.writeUint32(SSI_SSIENR, 0);
  rp2040.writeUint32(SSI_CTRLR0, 7 << 16);
  rp2040.writeUint32(SSI_SSIENR, 1);
  rp2040.writeUint32(SSI_SER, 1);
}

function forceCs(rp2040: RP2040, low: boolean) {
  rp2040.writeUint32(IO_QSPI_SS_CTRL, low ? OUTOVER_LOW : OUTOVER_HIGH);
}

/** 프레임을 하나씩 쓰고 응답 바이트를 읽는다. CS는 바깥에서 정한다. */
function transfer(rp2040: RP2040, bytes: number[]) {
  const response: number[] = [];
  for (const byte of bytes) {
    rp2040.writeUint32(SSI_DR0, byte);
    expect(rp2040.readUint32(SSI_SR) & SR_RFNE).toBeTruthy();
    response.push(rp2040.readUint32(SSI_DR0));
  }
  return response;
}

/** CS를 강제로 내리고 명령 하나를 보낸 뒤 CS를 올린다. */
function command(rp2040: RP2040, bytes: number[]) {
  forceCs(rp2040, true);
  const response = transfer(rp2040, bytes);
  forceCs(rp2040, false);
  return response;
}

function readStatus(rp2040: RP2040) {
  return command(rp2040, [CMD_RDSR1, 0])[1];
}

function writeEnable(rp2040: RP2040) {
  command(rp2040, [CMD_WREN]);
}

function createRp2040() {
  const rp2040 = new RP2040();
  setupSsi(rp2040);
  return rp2040;
}

describe('SSI flash 명령', () => {
  it('WREN 뒤에 RDSR이 WEL을 돌려주고 WRDI가 WEL을 끈다', () => {
    const rp2040 = createRp2040();
    expect(readStatus(rp2040)).toBe(0);
    writeEnable(rp2040);
    expect(readStatus(rp2040)).toBe(STATUS_WEL);
    command(rp2040, [CMD_WRDI]);
    expect(readStatus(rp2040)).toBe(0);
  });

  it('RDSR의 WIP는 쓰기·지우기 직후에도 항상 0이다', () => {
    const rp2040 = createRp2040();
    writeEnable(rp2040);
    command(rp2040, [CMD_PAGE_PROGRAM, ...addressBytes(0), 0x12]);
    expect(readStatus(rp2040) & STATUS_WIP).toBe(0);
    writeEnable(rp2040);
    command(rp2040, [CMD_SECTOR_ERASE, ...addressBytes(0)]);
    expect(readStatus(rp2040) & STATUS_WIP).toBe(0);
  });

  it('RDSR2는 QE가 켜진 값을 돌려주고 WRSR은 WEL이 있을 때만 상태 레지스터 2를 바꾼다', () => {
    const rp2040 = createRp2040();
    expect(command(rp2040, [CMD_RDSR2, 0])[1]).toBe(0x02);
    command(rp2040, [CMD_WRSR, 0x00, 0x00]);
    expect(command(rp2040, [CMD_RDSR2, 0])[1]).toBe(0x02);
    writeEnable(rp2040);
    command(rp2040, [CMD_WRSR, 0x00, 0x00]);
    expect(command(rp2040, [CMD_RDSR2, 0])[1]).toBe(0x00);
    expect(readStatus(rp2040) & STATUS_WEL).toBe(0);
  });

  it('page program이 데이터를 flash에 쓰고 XIP 읽기가 같은 값을 본다', () => {
    const rp2040 = createRp2040();
    writeEnable(rp2040);
    command(rp2040, [CMD_PAGE_PROGRAM, ...addressBytes(0x1000), 0xa5, 0x0f, 0x3c]);
    expect(Array.from(rp2040.flash.subarray(0x1000, 0x1004))).toEqual([0xa5, 0x0f, 0x3c, 0xff]);
    expect(rp2040.readUint32(XIP_BASE + 0x1000)).toBe(0xff3c0fa5);
  });

  it('page program은 기존 값과 비트 AND로 쓰고 WEL을 끈다', () => {
    const rp2040 = createRp2040();
    writeEnable(rp2040);
    command(rp2040, [CMD_PAGE_PROGRAM, ...addressBytes(0x2000), 0xf0]);
    writeEnable(rp2040);
    command(rp2040, [CMD_PAGE_PROGRAM, ...addressBytes(0x2000), 0x3c]);
    expect(rp2040.flash[0x2000]).toBe(0x30);
    expect(readStatus(rp2040) & STATUS_WEL).toBe(0);
  });

  it('WREN 없는 page program과 erase는 flash를 바꾸지 않는다', () => {
    const rp2040 = createRp2040();
    command(rp2040, [CMD_PAGE_PROGRAM, ...addressBytes(0x3000), 0x00]);
    expect(rp2040.flash[0x3000]).toBe(0xff);
    rp2040.flash.fill(0x00, 0x4000, 0x5000);
    command(rp2040, [CMD_SECTOR_ERASE, ...addressBytes(0x4000)]);
    expect(rp2040.flash[0x4000]).toBe(0x00);
  });

  it('page program이 256바이트 페이지 끝에서 같은 페이지의 처음으로 감긴다', () => {
    const rp2040 = createRp2040();
    writeEnable(rp2040);
    command(rp2040, [CMD_PAGE_PROGRAM, ...addressBytes(0x50fe), 0x01, 0x02, 0x03, 0x04]);
    expect(rp2040.flash[0x50fe]).toBe(0x01);
    expect(rp2040.flash[0x50ff]).toBe(0x02);
    expect(rp2040.flash[0x5000]).toBe(0x03);
    expect(rp2040.flash[0x5001]).toBe(0x04);
    expect(rp2040.flash[0x5100]).toBe(0xff);
  });

  it('페이지를 넘겨 받은 바이트는 같은 자리의 앞선 값을 덮어쓴다', () => {
    const rp2040 = createRp2040();
    writeEnable(rp2040);
    const data = Array.from({ length: 257 }, (_, index) => (index === 0 ? 0x00 : 0xaa));
    command(rp2040, [CMD_PAGE_PROGRAM, ...addressBytes(0x6000), ...data]);
    // 257번째 바이트(0xaa)가 첫 바이트(0x00)가 있던 자리로 다시 들어오므로 마지막 값이 이긴다
    expect(rp2040.flash[0x6000]).toBe(0xaa);
  });

  it.each([
    ['4KB sector erase(0x20)', CMD_SECTOR_ERASE, 0x1000],
    ['32KB block erase(0x52)', CMD_BLOCK_ERASE_32K, 0x8000],
    ['64KB block erase(0xD8)', CMD_BLOCK_ERASE_64K, 0x10000],
  ])('%s가 주소가 속한 블록만 0xff로 지운다', (_name, opcode, size) => {
    const rp2040 = createRp2040();
    const start = 0x20000;
    rp2040.flash.fill(0x00, start - size, start + 2 * size);
    writeEnable(rp2040);
    // 블록 안쪽의 임의 주소를 줘도 블록 시작으로 정렬해서 지운다
    command(rp2040, [opcode, ...addressBytes(start + size / 2 + 5)]);
    expect(rp2040.flash[start - 1]).toBe(0x00);
    expect(rp2040.flash[start]).toBe(0xff);
    expect(rp2040.flash[start + size - 1]).toBe(0xff);
    expect(rp2040.flash[start + size]).toBe(0x00);
    expect(readStatus(rp2040) & STATUS_WEL).toBe(0);
  });

  it.each([
    ['chip erase(0x60)', CMD_CHIP_ERASE_60],
    ['chip erase(0xC7)', CMD_CHIP_ERASE_C7],
  ])('%s가 flash 전체를 0xff로 지운다', (_name, opcode) => {
    const rp2040 = createRp2040();
    rp2040.flash.fill(0x00);
    writeEnable(rp2040);
    command(rp2040, [opcode]);
    expect(rp2040.flash[0]).toBe(0xff);
    expect(rp2040.flash[rp2040.flash.length - 1]).toBe(0xff);
  });

  it('CS가 올라가기 전에는 erase가 확정되지 않는다', () => {
    const rp2040 = createRp2040();
    rp2040.flash.fill(0x00, 0x7000, 0x8000);
    writeEnable(rp2040);
    forceCs(rp2040, true);
    transfer(rp2040, [CMD_SECTOR_ERASE, ...addressBytes(0x7000)]);
    expect(rp2040.flash[0x7000]).toBe(0x00);
    forceCs(rp2040, false);
    expect(rp2040.flash[0x7000]).toBe(0xff);
  });

  it('주소를 다 받기 전에 CS가 올라간 erase는 무시한다', () => {
    const rp2040 = createRp2040();
    rp2040.flash.fill(0x00, 0x9000, 0xa000);
    writeEnable(rp2040);
    command(rp2040, [CMD_SECTOR_ERASE, 0x00, 0x90]);
    expect(rp2040.flash[0x9000]).toBe(0x00);
  });

  it('READ DATA(0x03)는 주소 3바이트를 받은 뒤 그 주소부터 flash 바이트를 차례로 돌려준다', () => {
    const rp2040 = createRp2040();
    rp2040.flash.set([0x11, 0x22, 0x33, 0x44], 0x1234);
    const response = command(rp2040, [CMD_READ_DATA, ...addressBytes(0x1234), 0, 0, 0, 0]);
    // 명령과 주소를 보내는 동안 flash는 MISO를 구동하지 않는다. 모델은 0을 돌려준다.
    expect(response).toEqual([0, 0, 0, 0, 0x11, 0x22, 0x33, 0x44]);
  });

  it('READ DATA는 flash 마지막 바이트 다음에 0번지로 감긴다', () => {
    const rp2040 = createRp2040();
    const last = rp2040.flash.length - 1;
    rp2040.flash[last] = 0x5a;
    rp2040.flash[0] = 0xa5;
    const response = command(rp2040, [CMD_READ_DATA, ...addressBytes(last), 0, 0]);
    expect(response.slice(4)).toEqual([0x5a, 0xa5]);
  });

  it('CS를 올렸다 내린 다음 READ DATA는 앞 읽기의 진행 위치와 상관없이 새 주소부터 돌려준다', () => {
    const rp2040 = createRp2040();
    rp2040.flash.set([0x11, 0x22, 0x33], 0x100);
    rp2040.flash.set([0xaa, 0xbb], 0x200);
    // bootrom은 CRC가 맞지 않으면 같은 주소에서 다시 읽는다(§2.8.1.3.1). 두 번째 읽기도 주소 첫 바이트부터 나와야 한다.
    expect(command(rp2040, [CMD_READ_DATA, ...addressBytes(0x100), 0, 0, 0]).slice(4)).toEqual([
      0x11, 0x22, 0x33,
    ]);
    expect(command(rp2040, [CMD_READ_DATA, ...addressBytes(0x200), 0, 0]).slice(4)).toEqual([
      0xaa, 0xbb,
    ]);
  });

  it('알 수 없는 명령은 flash를 바꾸지 않고 WEL을 유지한다', () => {
    const rp2040 = createRp2040();
    writeEnable(rp2040);
    command(rp2040, [0xff, 0xff, 0xff, 0xff]);
    command(rp2040, [0xea, 0x00]);
    expect(readStatus(rp2040)).toBe(STATUS_WEL);
  });
});

describe('SSI 레지스터', () => {
  it('SR의 RFNE와 RXFLR이 수신 FIFO를 따르고 빈 FIFO의 DR0 읽기는 0이다', () => {
    const rp2040 = createRp2040();
    expect(rp2040.readUint32(SSI_SR) & SR_RFNE).toBe(0);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(0);
    expect(rp2040.readUint32(SSI_DR0)).toBe(0);
    forceCs(rp2040, true);
    rp2040.writeUint32(SSI_DR0, CMD_RDSR1);
    rp2040.writeUint32(SSI_DR0, 0);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(2);
    expect(rp2040.readUint32(SSI_SR) & SR_RFNE).toBe(SR_RFNE);
    rp2040.readUint32(SSI_DR0);
    rp2040.readUint32(SSI_DR0);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(0);
    expect(rp2040.readUint32(SSI_SR) & SR_RFNE).toBe(0);
  });

  it('수신 FIFO는 16단이고 넘친 응답은 버린다', () => {
    const rp2040 = createRp2040();
    forceCs(rp2040, true);
    for (let index = 0; index < 20; index++) {
      rp2040.writeUint32(SSI_DR0, 0);
    }
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(16);
  });

  it('RXFLR과 TXFLR은 읽기 전용이다', () => {
    const rp2040 = createRp2040();
    rp2040.writeUint32(SSI_RXFLR, 7);
    rp2040.writeUint32(SSI_TXFLR, 7);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(0);
    expect(rp2040.readUint32(SSI_TXFLR)).toBe(0);
  });

  it('SSI가 꺼져 있을 때 쓴 프레임은 버려지고 끄면 수신 FIFO가 빈다', () => {
    const rp2040 = createRp2040();
    forceCs(rp2040, true);
    rp2040.writeUint32(SSI_DR0, 0);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(1);
    rp2040.writeUint32(SSI_SSIENR, 0);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(0);
    rp2040.writeUint32(SSI_DR0, 0);
    expect(rp2040.readUint32(SSI_RXFLR)).toBe(0);
  });

  it('프레임 폭이 8비트보다 크면 상위 바이트부터 flash로 보내고 응답도 같은 배치로 모은다', () => {
    const rp2040 = createRp2040();
    writeEnable(rp2040);
    rp2040.writeUint32(SSI_SSIENR, 0);
    rp2040.writeUint32(SSI_CTRLR0, 31 << 16); // 32비트 프레임
    rp2040.writeUint32(SSI_SSIENR, 1);
    forceCs(rp2040, true);
    // 0x05 다음 세 바이트가 모두 상태 레지스터 값이다
    rp2040.writeUint32(SSI_DR0, 0x05000000);
    expect(rp2040.readUint32(SSI_DR0)).toBe(0x00020202);
    forceCs(rp2040, false);
  });
});

describe('SSI가 구동하는 CS', () => {
  it('SER로 구동하는 CS에서는 유휴를 확인할 때마다 명령이 끝난다', () => {
    const rp2040 = createRp2040();
    // OUTOVER를 쓰지 않는다. 부트 2단계처럼 SER과 FUNCSEL 0만으로 CS를 만든다.
    rp2040.writeUint32(SSI_DR0, CMD_WREN);
    expect(rp2040.readUint32(SSI_SR)).toBeTruthy(); // 유휴 확인 → CS 상승 → WREN 확정
    rp2040.readUint32(SSI_DR0);
    rp2040.writeUint32(SSI_DR0, CMD_RDSR1);
    rp2040.writeUint32(SSI_DR0, 0);
    rp2040.readUint32(SSI_SR);
    expect(rp2040.readUint32(SSI_DR0)).toBe(0);
    expect(rp2040.readUint32(SSI_DR0)).toBe(STATUS_WEL);
  });

  it('SER의 CS 비트가 꺼져 있으면 flash가 명령을 받지 않는다', () => {
    const rp2040 = createRp2040();
    rp2040.writeUint32(SSI_SER, 0);
    rp2040.writeUint32(SSI_DR0, CMD_WREN);
    rp2040.readUint32(SSI_SR);
    expect(readStatus(rp2040)).toBe(0);
  });
});

describe('IO_QSPI', () => {
  it('QSPI SS의 FUNCSEL 리셋값은 0x1f(NULL)이고 pull-up이라 pad가 high다', () => {
    const rp2040 = new RP2040();
    expect(rp2040.readUint32(IO_QSPI_SS_CTRL)).toBe(0x1f);
    expect(rp2040.readUint32(IO_QSPI_SS_STATUS) & STATUS_INFROMPAD).toBe(STATUS_INFROMPAD);
  });

  it('FUNCSEL이 NULL이면 SSI에 쓴 프레임을 flash가 받지 않는다', () => {
    const rp2040 = createRp2040();
    rp2040.writeUint32(IO_QSPI_SS_CTRL, 0x1f);
    rp2040.writeUint32(SSI_DR0, CMD_WREN);
    rp2040.readUint32(SSI_SR);
    expect(readStatus(rp2040)).toBe(0);
  });

  it('OUTOVER 2(low)는 SS pad를 low로 구동하고 OUTOVER 3(high)는 high로 구동한다', () => {
    const rp2040 = createRp2040();
    forceCs(rp2040, true);
    expect(rp2040.readUint32(IO_QSPI_SS_STATUS) & STATUS_INFROMPAD).toBe(0);
    expect(rp2040.readUint32(IO_QSPI_SS_STATUS) & STATUS_OUTTOPAD).toBe(0);
    forceCs(rp2040, false);
    expect(rp2040.readUint32(IO_QSPI_SS_STATUS) & STATUS_INFROMPAD).toBe(STATUS_INFROMPAD);
    expect(rp2040.readUint32(IO_QSPI_SS_STATUS) & STATUS_OUTTOPAD).toBe(STATUS_OUTTOPAD);
  });

  it('CTRL은 FUNCSEL·OUTOVER·OEOVER·INOVER·IRQOVER 비트만 저장한다', () => {
    const rp2040 = new RP2040();
    rp2040.writeUint32(IO_QSPI_SCLK_CTRL, 0xffffffff);
    // 표 329·331: 비트 27:18은 예약 비트라 0으로 읽는다.
    expect(rp2040.readUint32(IO_QSPI_SCLK_CTRL)).toBe(0x3003331f);
  });
});

describe('RP2040.bootFromFlash', () => {
  it('reset() 뒤에도 LR을 0으로 두어 부트 2단계가 flash 벡터 테이블로 넘어가게 한다', () => {
    const rp2040 = new RP2040();
    rp2040.core.LR = 0x1000fbdf; // 이전 실행이 남긴 값
    rp2040.reset();
    rp2040.bootFromFlash();
    expect(rp2040.core.LR).toBe(0);
  });

  it('SS를 SSI에 연결하고 SER를 켜서 부트 2단계의 SER 구동 명령이 flash에 닿는다', () => {
    const rp2040 = new RP2040();
    rp2040.bootFromFlash();
    expect(rp2040.core.PC).toBe(XIP_BASE);
    expect(rp2040.readUint32(IO_QSPI_SS_CTRL)).toBe(0);
    expect(rp2040.readUint32(SSI_SER)).toBe(1);
    // 부트 2단계의 read_flash_sreg 순서: SSI를 켜고 명령과 더미를 쓴 뒤 SR로 유휴를 확인한다.
    rp2040.writeUint32(SSI_SSIENR, 0);
    rp2040.writeUint32(SSI_CTRLR0, 7 << 16);
    rp2040.writeUint32(SSI_SSIENR, 1);
    rp2040.writeUint32(SSI_DR0, CMD_RDSR2);
    rp2040.writeUint32(SSI_DR0, CMD_RDSR2);
    rp2040.readUint32(SSI_SR);
    rp2040.readUint32(SSI_DR0);
    expect(rp2040.readUint32(SSI_DR0)).toBe(0x02); // QE
  });
});
