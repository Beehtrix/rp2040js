// BUSCTRL의 BUS_PRIORITY와 확인 비트를 RP2040 버스로 확인한다.
// 근거: 데이터시트 표 6(BUS_PRIORITY), 표 7(BUS_PRIORITY_ACK): 리셋값 0, 새 우선순위를 중재기가 받으면 1이 된다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const BUS_PRIORITY = 0x40030000;
const BUS_PRIORITY_ACK = 0x40030004;

describe('BUSCTRL BUS_PRIORITY_ACK', () => {
  it('우선순위를 쓰기 전에는 0이다(표 7 리셋값)', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(rp2040.readUint32(BUS_PRIORITY_ACK)).toBe(0);
  });

  it('BUS_PRIORITY를 쓰면 중재기가 바로 받아 1로 읽힌다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(BUS_PRIORITY, 0x1000);
    expect(rp2040.readUint32(BUS_PRIORITY_ACK)).toBe(1);
  });

  it('0을 써도 값을 새로 받은 것이라 1이다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(BUS_PRIORITY, 0);
    expect(rp2040.readUint32(BUS_PRIORITY_ACK)).toBe(1);
  });

  it('칩 리셋은 0으로 되돌린다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(BUS_PRIORITY, 0x1111);
    rp2040.reset();
    expect(rp2040.readUint32(BUS_PRIORITY_ACK)).toBe(0);
    expect(rp2040.readUint32(BUS_PRIORITY)).toBe(0);
  });
});
