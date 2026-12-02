/**
 * BasePeripheral이 `interrupts`에 읽기와 원자적 쓰기를 맡기는 연결부를 확인한다.
 * 별칭 산술과 라인 전송은 interrupt-registers.spec.ts가 본다.
 * 규칙은 docs/design/11-interrupt-registers.md에 있다.
 */
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';
import { InterruptRegisters } from './interrupt-registers.js';
import { BasePeripheral } from './peripheral.js';

const INTR = 0x00;
const INTE = 0x04;
/** interrupts가 맡지 않고 하위 클래스가 맡은 레지스터 */
const OWN = 0x40;
const OTHER = 0x80;

const ATOMIC_NORMAL = 0;
const ATOMIC_XOR = 1;
const ATOMIC_SET = 2;

class TestPeripheral extends BasePeripheral {
  readonly interrupts = new InterruptRegisters(() => {}, { bits: 0xff, intr: INTR, irq: 9 });
  readonly warnings: string[] = [];
  readonly writes: [number, number][] = [];
  readonly reads: number[] = [];

  readUint32(offset: number) {
    this.reads.push(offset);
    if (offset === OWN) {
      return 0x1234;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    this.writes.push([offset, value]);
  }

  warn(msg: string) {
    this.warnings.push(msg);
  }
}

/** 칩 모델을 만들어 TestPeripheral을 붙인다. */
function create() {
  return new TestPeripheral(new RP2040(new MockClock()), 'test');
}

/** writeUint32를 재정의하지 않는 주변장치. 직접 쓰기가 기본 구현으로 간다. */
class PlainPeripheral extends BasePeripheral {
  readonly interrupts = new InterruptRegisters(() => {}, { bits: 0xff, intr: INTR, irq: 9 });
}

// 연결부는 쓰기에서 interrupts를 먼저 부르고, 읽기에서는 하위 클래스의 switch를 먼저 본다.
describe('BasePeripheral: 인터럽트 레지스터 연결', () => {
  it('interrupts가 맡은 offset의 읽기는 interrupts의 값을 돌려주고 경고하지 않는다', () => {
    const peripheral = create();
    peripheral.interrupts.set(0x03);
    expect(peripheral.readUint32(INTR)).toBe(0x03);
    expect(peripheral.warnings).toEqual([]);
  });

  it('INTR의 XOR 별칭 쓰기는 읽은 값과 섞지 않은 쓴 값으로 지운다', () => {
    const peripheral = create();
    peripheral.interrupts.set(0x07);
    peripheral.writeUint32Atomic(INTR, 0x01, ATOMIC_XOR);
    expect(peripheral.readUint32(INTR)).toBe(0x06);
  });

  it('interrupts가 맡은 offset의 쓰기는 하위 클래스의 writeUint32를 부르지 않는다', () => {
    const peripheral = create();
    peripheral.writeUint32Atomic(INTE, 0x0f, ATOMIC_NORMAL);
    peripheral.writeUint32Atomic(INTR, 0x01, ATOMIC_NORMAL);
    expect(peripheral.writes).toEqual([]);
    expect(peripheral.readUint32(INTE)).toBe(0x0f);
  });

  it('interrupts가 맡지 않은 offset의 SET 별칭은 읽은 값과 합친 값으로 writeUint32를 부른다', () => {
    const peripheral = create();
    peripheral.writeUint32Atomic(OWN, 0x0001, ATOMIC_SET);
    expect(peripheral.writes).toEqual([[OWN, 0x1235]]);
  });

  it('interrupts가 맡지 않은 offset의 읽기는 기본 경고와 0xffffffff을 돌려준다', () => {
    const peripheral = create();
    expect(peripheral.readUint32(OTHER)).toBe(0xffffffff);
    expect(peripheral.warnings[0]).toContain('Unimplemented peripheral read from 0x80');
  });

  it('하위 클래스가 읽기에서 먼저 맡은 offset은 interrupts보다 우선한다', () => {
    const peripheral = create();
    expect(peripheral.readUint32(OWN)).toBe(0x1234);
  });

  it('writeUint32를 직접 불러도 interrupts가 맡은 offset을 처리한다', () => {
    const peripheral = new PlainPeripheral(new RP2040(new MockClock()), 'plain');
    peripheral.writeUint32(INTE, 0x0f);
    expect(peripheral.readUint32(INTE)).toBe(0x0f);
    peripheral.interrupts.set(0x03);
    peripheral.writeUint32(INTR, 0x01);
    expect(peripheral.readUint32(INTR)).toBe(0x02);
  });
});
