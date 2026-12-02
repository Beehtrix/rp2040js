// 박자 생성기(TICK 레지스터와 박자 계산)를 가상 시계로 확인한다.
// 모듈 경계는 `frequency`·`ticks`·`nanosUntilTick`·`onChange`·`readTick`·`writeTick`이고,
// clk_ref는 가짜 클록 묶음으로 바꿔 가며 확인한다. 규칙은 docs/design/14-tick-generator.md에 있다.
import { describe, expect, it } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import type { ClockName } from './peripherals/clocks.js';
import { RP2040, type ClockListener } from './rp2040.js';
import { TickGenerator } from './tick-generator.js';

const TICK_ENABLE = 1 << 9;
const TICK_RUNNING = 1 << 10;
const TICK_COUNT_MASK = 0x1ff << 11;

const WATCHDOG_TICK = 0x4005802c;
const WATCHDOG_TICK_SET = 0x4005a02c;
const WATCHDOG_TICK_CLR = 0x4005b02c;
const WATCHDOG_TICK_XOR = 0x4005902c;

const CLK_REF_CTRL = 0x40008030;
const CLK_REF_SRC_XOSC = 0x2;

const ROSC_HZ = 6_500_000;
const XOSC_HZ = 12_000_000;

/** clk_ref 주파수를 시험이 정하는 가짜 클록 묶음. `setRef`가 리스너를 부른다. */
class FakeClocks {
  private refHz: number;
  private readonly listeners = new Set<ClockListener>();

  constructor(refHz: number) {
    this.refHz = refHz;
  }

  frequency(_name: ClockName) {
    return this.refHz;
  }

  onChange(_name: ClockName, listener: ClockListener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setRef(hz: number) {
    const oldHz = this.refHz;
    this.refHz = hz;
    for (const listener of this.listeners) {
      listener(hz, oldHz);
    }
  }
}

function createGenerator(refHz = XOSC_HZ) {
  const clock = new MockClock();
  const clocks = new FakeClocks(refHz);
  const generator = new TickGenerator(clock, clocks);
  return { clock, clocks, generator };
}

describe('박자 생성기 리셋값', () => {
  it('ENABLE=1, CYCLES=0이라 TICK이 RUNNING|ENABLE이고 박자는 1 MHz다', () => {
    const { generator } = createGenerator();
    expect(generator.readTick()).toBe(TICK_RUNNING | TICK_ENABLE);
    expect(generator.frequency).toBe(1_000_000);
  });

  it('CYCLES=0이면 clk_ref와 관계없이 1 µs마다 박자가 1씩 늘어난다', () => {
    const { clock, generator } = createGenerator(ROSC_HZ);
    clock.advance(10);
    expect(generator.ticks).toBe(10);
  });

  it('1 µs 미만은 박자가 아니다', () => {
    const { clock, generator } = createGenerator();
    clock.tick(999);
    expect(generator.ticks).toBe(0);
    clock.tick(1);
    expect(generator.ticks).toBe(1);
  });
});

describe('TICK 레지스터', () => {
  it('CYCLES와 ENABLE을 저장하고 읽는다', () => {
    const { generator } = createGenerator();
    generator.writeTick(TICK_ENABLE | 12);
    expect(generator.readTick()).toBe(TICK_RUNNING | TICK_ENABLE | 12);
    generator.writeTick(0x1ff);
    expect(generator.readTick()).toBe(0x1ff);
  });

  it('RUNNING·COUNT와 CYCLES 위 비트는 쓰기를 무시하고 COUNT는 0으로 읽힌다', () => {
    const { generator } = createGenerator();
    generator.writeTick(0xffffffff);
    expect(generator.readTick() & TICK_COUNT_MASK).toBe(0);
    expect(generator.readTick()).toBe(TICK_RUNNING | TICK_ENABLE | 0x1ff);
  });

  it('ENABLE=0이면 RUNNING도 0으로 읽히고 CYCLES는 남는다', () => {
    const { generator } = createGenerator();
    generator.writeTick(12);
    expect(generator.readTick()).toBe(12);
  });

  it('reset()은 ENABLE=1, CYCLES=0으로 돌린다', () => {
    const { generator } = createGenerator();
    generator.writeTick(12);
    generator.reset();
    expect(generator.readTick()).toBe(TICK_RUNNING | TICK_ENABLE);
    expect(generator.frequency).toBe(1_000_000);
  });

  it('reset()은 센 박자 수를 줄이지 않는다', () => {
    const { clock, generator } = createGenerator();
    clock.advance(10);
    generator.reset();
    expect(generator.ticks).toBe(10);
    clock.advance(1);
    expect(generator.ticks).toBe(11);
  });
});

describe('CYCLES 분주', () => {
  it('CYCLES가 0이 아니면 clk_ref를 CYCLES로 나눈다. XOSC 12 MHz ÷ 12는 1 MHz다', () => {
    const { clock, generator } = createGenerator(XOSC_HZ);
    generator.writeTick(TICK_ENABLE | 12);
    expect(generator.frequency).toBe(1_000_000);
    clock.advance(10);
    expect(generator.ticks).toBe(10);
  });

  it('ROSC 6.5 MHz ÷ 12는 약 541.7 kHz라 박자가 1 µs보다 느리다', () => {
    const { clock, generator } = createGenerator(ROSC_HZ);
    generator.writeTick(TICK_ENABLE | 12);
    expect(generator.frequency).toBeCloseTo(541_666.67, 1);
    clock.advance(1000);
    expect(generator.ticks).toBe(541);
  });

  it('clk_ref가 바뀌면 분주 결과를 따라간다', () => {
    const { clock, clocks, generator } = createGenerator(ROSC_HZ);
    generator.writeTick(TICK_ENABLE | 12);
    clock.advance(1000);
    expect(generator.ticks).toBe(541);

    clocks.setRef(XOSC_HZ);
    expect(generator.frequency).toBe(1_000_000);
    clock.advance(10);
    // 바뀔 때 1박자 미만의 경과는 버리므로 541 + 10이다
    expect(generator.ticks).toBe(551);
  });

  it('CYCLES=0이면 clk_ref가 바뀌어도 박자가 그대로라 알림이 없다', () => {
    const { clocks, generator } = createGenerator(ROSC_HZ);
    let changes = 0;
    generator.onChange(() => changes++);
    clocks.setRef(XOSC_HZ);
    expect(changes).toBe(0);
  });
});

describe('ENABLE 정지와 재개', () => {
  it('ENABLE=0이면 박자가 서고 주파수는 0, nanosUntilTick은 Infinity다', () => {
    const { clock, generator } = createGenerator();
    clock.advance(5);
    generator.writeTick(0);
    expect(generator.frequency).toBe(0);
    clock.advance(1000);
    expect(generator.ticks).toBe(5);
    expect(generator.nanosUntilTick(6)).toBe(Infinity);
  });

  it('다시 켜면 선 자리에서 이어서 센다', () => {
    const { clock, generator } = createGenerator();
    clock.advance(5);
    generator.writeTick(0);
    clock.advance(1000);
    generator.writeTick(TICK_ENABLE);
    clock.advance(3);
    expect(generator.ticks).toBe(8);
  });

  it('정지 중에도 clk_ref가 바뀌면 박자는 0 Hz로 남는다', () => {
    const { clock, clocks, generator } = createGenerator(ROSC_HZ);
    generator.writeTick(12);
    clocks.setRef(XOSC_HZ);
    clock.advance(10);
    expect(generator.frequency).toBe(0);
    expect(generator.ticks).toBe(0);
  });

  it('정지·재개를 리스너에 알린다', () => {
    const { generator } = createGenerator();
    const seen: number[] = [];
    generator.onChange(() => seen.push(generator.frequency));
    generator.writeTick(0);
    generator.writeTick(TICK_ENABLE);
    expect(seen).toEqual([0, 1_000_000]);
  });
});

describe('속도가 바뀔 때 박자 누적', () => {
  it('바뀐 시각까지 센 정수 박자만 남기고 1박자 미만 경과는 버린 뒤 새 속도로 이어 센다', () => {
    const { clock, generator } = createGenerator(XOSC_HZ);
    clock.tick(2500);
    generator.writeTick(TICK_ENABLE | 24); // 500 kHz
    expect(generator.ticks).toBe(2);
    // 버리지 않으면 2.5 µs 지점에서 이어 3.5 µs에 1박자가 찍힌다. 버렸으므로 2 µs 뒤다
    clock.tick(1999);
    expect(generator.ticks).toBe(2);
    clock.tick(1);
    expect(generator.ticks).toBe(3);
  });

  it('주파수가 같으면 1박자 미만 경과를 버리지 않는다', () => {
    const { clock, generator } = createGenerator(XOSC_HZ);
    clock.tick(2500);
    generator.writeTick(TICK_ENABLE | 12); // CYCLES만 바뀌고 1 MHz 그대로
    clock.tick(500);
    expect(generator.ticks).toBe(3);
  });

  it('리스너가 불릴 때 ticks는 바뀌기 전까지 센 값이고 frequency는 새 값이다', () => {
    const { clock, generator } = createGenerator(XOSC_HZ);
    const seen: Array<[number, number]> = [];
    generator.onChange(() => seen.push([generator.ticks, generator.frequency]));
    clock.tick(2500);
    generator.writeTick(TICK_ENABLE | 24);
    expect(seen).toEqual([[2, 500_000]]);
  });

  it('속도를 여러 번 바꿔도 센 박자가 줄거나 어긋나지 않는다', () => {
    const { clock, generator } = createGenerator(XOSC_HZ);
    clock.advance(4);
    generator.writeTick(TICK_ENABLE | 24); // 500 kHz
    clock.advance(4);
    generator.writeTick(0);
    clock.advance(4);
    generator.writeTick(TICK_ENABLE | 6); // 2 MHz
    clock.advance(4);
    expect(generator.ticks).toBe(4 + 2 + 8);
  });
});

describe('nanosUntilTick', () => {
  it('박자 수가 n이 될 때까지 남은 시간을 돌려준다', () => {
    const { clock, generator } = createGenerator();
    clock.tick(500);
    expect(generator.nanosUntilTick(10)).toBe(9500);
  });

  it('이미 지났거나 지금이면 0이다', () => {
    const { clock, generator } = createGenerator();
    clock.advance(10);
    expect(generator.nanosUntilTick(10)).toBe(0);
    expect(generator.nanosUntilTick(3)).toBe(0);
  });

  it('돌려준 시간만큼 가면 박자 수가 n에 닿는다. 정수 나노초가 아닌 박자도 그렇다', () => {
    const { clock, generator } = createGenerator(ROSC_HZ);
    generator.writeTick(TICK_ENABLE | 12);
    clock.tick(777);
    for (let n = generator.ticks + 1; n < 2000; n += 7) {
      clock.tick(generator.nanosUntilTick(n));
      expect(generator.ticks).toBe(n);
    }
  });

  it('시계 나노초가 커도 돌려준 시간만큼 가면 박자가 n에 닿는다', () => {
    const { clock, generator } = createGenerator(ROSC_HZ);
    generator.writeTick(TICK_ENABLE | 12);
    clock.tick(1e15);
    const end = generator.ticks + 500;
    for (let n = generator.ticks + 1; n < end; n += 3) {
      clock.tick(generator.nanosUntilTick(n));
      expect(generator.ticks).toBeGreaterThanOrEqual(n);
    }
  });
});

describe('onChange', () => {
  it('해제 함수를 부르면 더 이상 알리지 않는다', () => {
    const { generator } = createGenerator();
    let changes = 0;
    const off = generator.onChange(() => changes++);
    generator.writeTick(0);
    off();
    generator.writeTick(TICK_ENABLE);
    expect(changes).toBe(1);
  });

  it('리스너가 던져도 나머지 리스너를 부르고 첫 예외를 다시 던진다', () => {
    const { generator } = createGenerator();
    let reached = false;
    generator.onChange(() => {
      throw new Error('첫 리스너 실패');
    });
    generator.onChange(() => {
      reached = true;
    });
    expect(() => generator.writeTick(0)).toThrow('첫 리스너 실패');
    expect(reached).toBe(true);
    expect(generator.frequency).toBe(0);
  });
});

describe('RP2040 연결', () => {
  function createChip() {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    return { clock, rp2040 };
  }

  it('WATCHDOG TICK 읽기·쓰기가 박자 생성기로 간다', () => {
    const { rp2040 } = createChip();
    expect(rp2040.readUint32(WATCHDOG_TICK)).toBe(TICK_RUNNING | TICK_ENABLE);
    rp2040.writeUint32(WATCHDOG_TICK, TICK_ENABLE | 12);
    expect(rp2040.tickGenerator.readTick()).toBe(TICK_RUNNING | TICK_ENABLE | 12);
    expect(rp2040.readUint32(WATCHDOG_TICK)).toBe(TICK_RUNNING | TICK_ENABLE | 12);
  });

  // bootrom은 BOOTSEL·부트 2단계 없음 경로에서 TICK에 0xc(CYCLES=12, ENABLE=0)를 쓰고
  // SET 별칭(0x4005a02c)으로 0x200을 쓴다. 별칭은 읽고-수정하고-쓰는 방식이라 CYCLES를 읽을 수 있어야 한다.
  it('bootrom 경로: 0xc를 쓴 뒤 SET 별칭으로 0x200을 쓰면 CYCLES=12, ENABLE=1이다', () => {
    const { clock, rp2040 } = createChip();
    rp2040.writeUint32(WATCHDOG_TICK, 0xc);
    expect(rp2040.tickGenerator.frequency).toBe(0);
    rp2040.writeUint32(WATCHDOG_TICK_SET, 0x200);
    expect(rp2040.readUint32(WATCHDOG_TICK)).toBe(TICK_RUNNING | TICK_ENABLE | 12);
    expect(rp2040.tickGenerator.frequency).toBe(rp2040.clocks.frequency('ref') / 12);
    clock.advance(1000);
    expect(rp2040.tickGenerator.ticks).toBeGreaterThan(0);
  });

  it('CLR·XOR 별칭도 CYCLES를 보존한다', () => {
    const { rp2040 } = createChip();
    rp2040.writeUint32(WATCHDOG_TICK, TICK_ENABLE | 12);
    rp2040.writeUint32(WATCHDOG_TICK_CLR, TICK_ENABLE);
    expect(rp2040.readUint32(WATCHDOG_TICK)).toBe(12);
    rp2040.writeUint32(WATCHDOG_TICK_XOR, TICK_ENABLE | 1);
    expect(rp2040.readUint32(WATCHDOG_TICK)).toBe(TICK_RUNNING | TICK_ENABLE | 13);
  });

  it('RP2040.reset()이 박자 생성기를 리셋한다', () => {
    const { rp2040 } = createChip();
    rp2040.writeUint32(WATCHDOG_TICK, 0x20c);
    rp2040.reset();
    expect(rp2040.readUint32(WATCHDOG_TICK)).toBe(TICK_RUNNING | TICK_ENABLE);
  });

  it('CLK_REF_CTRL로 clk_ref가 ROSC에서 XOSC로 바뀌면 분주 결과가 따라간다', () => {
    const { rp2040 } = createChip();
    rp2040.writeUint32(WATCHDOG_TICK, 0x20c);
    // 리셋 직후 clk_ref는 ROSC다. 펌웨어가 클록을 설정하기 전의 CYCLES=12는 541.7 kHz다
    expect(rp2040.clocks.frequency('ref')).toBe(ROSC_HZ);
    expect(rp2040.tickGenerator.frequency).toBe(ROSC_HZ / 12);
    rp2040.writeUint32(CLK_REF_CTRL, CLK_REF_SRC_XOSC);
    expect(rp2040.tickGenerator.frequency).toBe(1_000_000);
  });
});
