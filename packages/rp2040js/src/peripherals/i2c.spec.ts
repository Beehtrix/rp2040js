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
