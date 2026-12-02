// I2C 인터럽트 마스크의 리셋값과 쓰기를 RP2040 버스로 확인한다. 근거: 데이터시트 표 483(IC_INTR_MASK, 리셋값 0x8ff).
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { IRQ } from '../irq.js';
import { RP2040 } from '../rp2040.js';

const I2C0_BASE = 0x40044000;
const IC_INTR_STAT = I2C0_BASE + 0x2c;
const IC_INTR_MASK = I2C0_BASE + 0x30;
const IC_RAW_INTR_STAT = I2C0_BASE + 0x34;
const IC_DATA_CMD = I2C0_BASE + 0x10;
// M_GEN_CALL(11)과 M_RX_DONE..M_RX_UNDER(7..0)가 켜져 있다
const INTR_MASK_RESET = 0x8ff;
const R_RX_UNDER = 1 << 0;
const NVIC_ISPR = 0xe000e200;
const NVIC_ICPR = 0xe000e280;
const IC_ENABLE = I2C0_BASE + 0x6c;
const R_STOP_DET = 1 << 9;
const I2C0_IRQ = IRQ.I2C0;

describe('RPI2C: IC_INTR_MASK 리셋값', () => {
  it('생성 직후와 reset() 뒤 IC_INTR_MASK는 0x8ff다', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(rp2040.readUint32(IC_INTR_MASK)).toBe(INTR_MASK_RESET);
    rp2040.writeUint32(IC_INTR_MASK, 0);
    rp2040.reset();
    expect(rp2040.readUint32(IC_INTR_MASK)).toBe(INTR_MASK_RESET);
  });

  it('마스크를 쓰지 않아도 RX_UNDER가 IC_INTR_STAT에 보이고 I2C0_IRQ가 pending이 된다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.readUint32(IC_DATA_CMD); // 빈 RX FIFO 읽기는 R_RX_UNDER를 세운다
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_RX_UNDER).toBe(R_RX_UNDER);
    expect(rp2040.readUint32(IC_INTR_STAT) & R_RX_UNDER).toBe(R_RX_UNDER);
    expect(rp2040.readUint32(NVIC_ISPR) & (1 << I2C0_IRQ)).toBe(1 << I2C0_IRQ);
  });

  it('IC_INTR_MASK 쓰기는 마스크를 바꾸고 0을 쓰면 IC_INTR_STAT과 IRQ 라인이 내려간다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.readUint32(IC_DATA_CMD); // R_RX_UNDER
    rp2040.writeUint32(IC_INTR_MASK, 0);
    expect(rp2040.readUint32(IC_INTR_MASK)).toBe(0);
    expect(rp2040.readUint32(IC_INTR_STAT)).toBe(0);
    // NVIC pending은 래치라 ICPR로 지운 뒤 다시 pending이 되지 않으면 라인이 low다
    rp2040.writeUint32(NVIC_ICPR, 1 << I2C0_IRQ);
    expect(rp2040.readUint32(NVIC_ISPR) & (1 << I2C0_IRQ)).toBe(0);
    rp2040.writeUint32(IC_INTR_MASK, 0xffffffff);
    expect(rp2040.readUint32(IC_INTR_MASK)).toBe(0x1fff);
  });

  it('리셋값으로 마스크된 STOP_DET는 raw에만 나타나고 IC_INTR_STAT에는 나타나지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    const i2c = rp2040.i2c[0];
    i2c.onConnect = () => i2c.completeConnect(true);
    i2c.onWriteByte = () => i2c.completeWrite(true);
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.writeUint32(IC_DATA_CMD, 0x200); // STOP을 붙인 1바이트 쓰기
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_STOP_DET).toBe(R_STOP_DET);
    expect(rp2040.readUint32(IC_INTR_STAT) & R_STOP_DET).toBe(0);
  });
});

const IC_CON = I2C0_BASE + 0x00;
const IC_RX_TL = I2C0_BASE + 0x38;
const IC_TX_TL = I2C0_BASE + 0x3c;
const R_TX_EMPTY = 1 << 4;
const R_RX_FULL = 1 << 2;
const R_START_DET = 1 << 10;
const R_RX_OVER = 1 << 1;
const CMD_READ = 1 << 8;
const TX_EMPTY_CTRL = 1 << 8;

/** 주소에 ACK하고 읽기마다 0x42를 돌려주는 I2C0을 만든다. */
function createReader() {
  const rp2040 = new RP2040(new MockClock());
  const i2c = rp2040.i2c[0];
  i2c.onConnect = () => i2c.completeConnect(true);
  i2c.onReadByte = () => i2c.completeRead(0x42);
  return rp2040;
}

/** NVIC pending은 래치다. ICPR로 지운 뒤에도 pending이면 I2C0_IRQ 라인이 high다. */
function irqLineHigh(rp2040: RP2040) {
  rp2040.writeUint32(NVIC_ICPR, 1 << I2C0_IRQ);
  return (rp2040.readUint32(NVIC_ISPR) & (1 << I2C0_IRQ)) !== 0;
}

// TX_EMPTY와 RX_FULL은 FIFO 수준을 따르는 레벨 신호다. IC_ENABLE=0은 상태 비트를 지운다(표 484).
// IRQ 라인 단언은 마스크를 한 비트로 좁혀 다른 레벨 비트가 라인을 붙잡지 않게 한다.
describe('RPI2C: IC_RAW_INTR_STAT 자동 갱신', () => {
  it('IC_ENABLE=1이면 빈 TX FIFO로 TX_EMPTY가 서고 IC_ENABLE=0이면 내려가 IRQ 라인도 내려간다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(IC_ENABLE, 1);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_TX_EMPTY).toBe(R_TX_EMPTY);
    expect(irqLineHigh(rp2040)).toBe(true);
    rp2040.writeUint32(IC_ENABLE, 0);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_TX_EMPTY).toBe(0);
    expect(irqLineHigh(rp2040)).toBe(false);
  });

  it('RX_FULL은 RX FIFO 수준이 IC_RX_TL보다 큰 동안 유지되고 IC_RX_TL 이하가 되면 꺼져 IRQ 라인도 따른다', () => {
    const rp2040 = createReader();
    rp2040.writeUint32(IC_INTR_MASK, R_RX_FULL);
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.writeUint32(IC_DATA_CMD, CMD_READ);
    rp2040.writeUint32(IC_DATA_CMD, CMD_READ);
    // IC_RX_TL 0: 두 바이트 중 하나를 읽어도 수준 1이 0보다 커서 RX_FULL이 남는다
    rp2040.readUint32(IC_DATA_CMD);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_RX_FULL).toBe(R_RX_FULL);
    expect(irqLineHigh(rp2040)).toBe(true);
    rp2040.readUint32(IC_DATA_CMD);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_RX_FULL).toBe(0);
    expect(irqLineHigh(rp2040)).toBe(false);
  });

  it('IC_RX_TL을 올리면 수준이 임계값 이하가 되어 RX_FULL과 IRQ 라인이 내려간다', () => {
    const rp2040 = createReader();
    rp2040.writeUint32(IC_INTR_MASK, R_RX_FULL);
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.writeUint32(IC_DATA_CMD, CMD_READ);
    expect(irqLineHigh(rp2040)).toBe(true);
    rp2040.writeUint32(IC_RX_TL, 1);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_RX_FULL).toBe(0);
    expect(irqLineHigh(rp2040)).toBe(false);
  });

  it('TX FIFO 수준이 IC_TX_TL을 넘으면 TX_EMPTY가 꺼지고 IC_TX_TL을 올리면 다시 선다', () => {
    const rp2040 = new RP2040(new MockClock());
    const i2c = rp2040.i2c[0];
    i2c.onStart = () => {}; // START를 끝내지 않아 TX FIFO가 남는다
    rp2040.writeUint32(IC_INTR_MASK, R_TX_EMPTY);
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.writeUint32(IC_DATA_CMD, 0);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_TX_EMPTY).toBe(0);
    expect(irqLineHigh(rp2040)).toBe(false);
    rp2040.writeUint32(IC_TX_TL, 1);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_TX_EMPTY).toBe(R_TX_EMPTY);
    expect(irqLineHigh(rp2040)).toBe(true);
  });

  it('TX_EMPTY_CTRL이 켜져 있으면 꺼낸 명령의 전송이 끝나야 TX_EMPTY가 선다', () => {
    const rp2040 = new RP2040(new MockClock());
    const i2c = rp2040.i2c[0];
    i2c.onConnect = () => i2c.completeConnect(true);
    i2c.onWriteByte = () => {}; // 쓰기 전송을 끝내지 않는다
    rp2040.writeUint32(IC_CON, rp2040.readUint32(IC_CON) | TX_EMPTY_CTRL);
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.writeUint32(IC_DATA_CMD, 0x55);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_TX_EMPTY).toBe(0);
    i2c.completeWrite(true);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_TX_EMPTY).toBe(R_TX_EMPTY);
  });

  it('주소 NACK로 TX FIFO가 비면 TX_EMPTY가 서고 IRQ 라인도 오른다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(IC_INTR_MASK, R_TX_EMPTY);
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.writeUint32(IC_DATA_CMD, 0); // 기본 onConnect는 주소에 NACK한다
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_TX_EMPTY).toBe(R_TX_EMPTY);
    expect(irqLineHigh(rp2040)).toBe(true);
  });

  it('IC_ENABLE=0은 RX FIFO가 넘쳐 선 RX_OVER를 지운다', () => {
    const rp2040 = createReader();
    rp2040.writeUint32(IC_ENABLE, 1);
    // RX FIFO 16칸을 넘겨 17번째 바이트에서 RX_OVER
    for (let i = 0; i < 17; i++) rp2040.writeUint32(IC_DATA_CMD, CMD_READ);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_RX_OVER).toBe(R_RX_OVER);
    rp2040.writeUint32(IC_ENABLE, 0);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_RX_OVER).toBe(0);
  });

  it('IC_ENABLE=0은 RX_FULL과 RX_UNDER를 지우고 START_DET는 남기며 IRQ 라인을 내린다', () => {
    const rp2040 = createReader();
    rp2040.writeUint32(IC_INTR_MASK, R_RX_FULL | R_RX_UNDER);
    rp2040.writeUint32(IC_ENABLE, 1);
    rp2040.writeUint32(IC_DATA_CMD, CMD_READ);
    rp2040.readUint32(IC_DATA_CMD);
    rp2040.readUint32(IC_DATA_CMD); // 빈 FIFO 읽기로 RX_UNDER
    rp2040.writeUint32(IC_DATA_CMD, CMD_READ); // RX_FULL
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & (R_RX_FULL | R_RX_UNDER)).toBe(
      R_RX_FULL | R_RX_UNDER,
    );
    rp2040.writeUint32(IC_ENABLE, 0);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & (R_RX_FULL | R_RX_UNDER)).toBe(0);
    expect(rp2040.readUint32(IC_RAW_INTR_STAT) & R_START_DET).toBe(R_START_DET);
    expect(irqLineHigh(rp2040)).toBe(false);
  });
});
