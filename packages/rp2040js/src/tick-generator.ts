// TIMER·watchdog·SysTick(CLKSOURCE=0)에 기준 박자(tick)를 주는 박자 생성기다.
// 칩에서는 WATCHDOG 블록의 TICK 레지스터가 clk_ref를 CYCLES로 나눠 1 µs tick을 만든다(§4.7.2).
// `RP2040`이 하나를 소유하고, 소비자는 `ticks`·`nanosUntilTick`·`onChange`로 박자를 센다.
// 규칙은 docs/design/14-tick-generator.md에 있다.
import type { IClock } from './clock/clock.js';
import type { RPClocks } from './peripherals/clocks.js';

// TICK 레지스터 필드(표 571). COUNT[19:11]는 모델링하지 않아 0으로 읽힌다.
const TICK_RUNNING = 1 << 10;
const TICK_ENABLE = 1 << 9;
const TICK_CYCLES_MASK = 0x1ff;

/** CYCLES가 0일 때 쓰는 공칭 박자 주파수(Hz). 공칭 주기는 1 µs다. */
export const NOMINAL_TICK_FREQUENCY = 1_000_000;

const NANOS_PER_SECOND = 1e9;

/**
 * 경과 시각을 박자 수로 바꿀 때 부동소수점 오차를 받아 주는 허용치(박자 단위).
 * 정확히 N박자 뒤인 시각이 N - 1e-12처럼 계산돼 N-1로 내림되는 일을 막는다.
 */
const TICK_EPSILON = 1e-6;

/**
 * SysTick이 박자를 세는 데 필요한 최소 인터페이스. `TickGenerator`가 구현한다.
 * 단위 테스트는 박자 생성기 없이 이 인터페이스만 가짜로 만들어 쓴다.
 */
export interface TickSource {
  /** 지금까지 센 정수 박자 수. 정지 중에는 늘지 않고, 리셋해도 줄지 않는다. */
  readonly ticks: number;

  /** 박자 수가 `n`이 될 때까지 남은 시간(ns). 이미 지났으면 0, 정지 중이면 Infinity다. */
  nanosUntilTick(n: number): number;

  /** 박자 주파수나 정지 상태가 바뀔 때 부를 `listener`를 등록한다. 해제 함수를 돌려준다. */
  onChange(listener: () => void): () => boolean;
}

export class TickGenerator implements TickSource {
  private readonly listeners = new Set<() => void>();

  private enabled = true;
  private cycles = 0;
  // 지금 박자 주파수(Hz). 정지면 0이다. 상태가 바뀔 때마다 `refresh()`가 다시 정한다.
  private hz: number;

  // baseNanos 시각에 센 박자 수가 baseTicks다. 그 뒤 경과 박자는 읽을 때 계산한다.
  private baseTicks = 0;
  private baseNanos: number;

  constructor(
    private readonly clock: IClock,
    private readonly clocks: Pick<RPClocks, 'frequency' | 'onChange'>,
  ) {
    this.baseNanos = clock.nanos;
    this.hz = this.computeFrequency();
    // clk_ref가 바뀌면 CYCLES 분주 결과도 바뀐다
    clocks.onChange('ref', () => this.refresh());
  }

  /** 박자 주파수(Hz). 정지면 0이다. */
  get frequency() {
    return this.hz;
  }

  get ticks() {
    return this.baseTicks + this.elapsedTicks();
  }

  nanosUntilTick(n: number) {
    if (this.hz === 0) {
      return Infinity;
    }
    const dueNanos = this.baseNanos + ((n - this.baseTicks) * NANOS_PER_SECOND) / this.hz;
    return Math.max(0, dueNanos - this.clock.nanos);
  }

  /**
   * 박자 주파수나 정지 상태가 바뀔 때마다 `listener`를 부른다. 해제 함수를 돌려준다.
   * 부를 때 `ticks`는 바뀌기 전까지 센 박자를 이미 반영한 값이고, `frequency`는 새 값이다.
   */
  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * TICK 레지스터를 리셋값(ENABLE=1, CYCLES=0)으로 돌린다.
   * `ticks`는 줄지 않는다. 소비자는 박자 수의 차이로 센다.
   */
  reset() {
    this.enabled = true;
    this.cycles = 0;
    this.refresh();
  }

  /** TICK(WATCHDOG 0x2c)을 읽는다. COUNT는 모델링하지 않아 0이고, RUNNING은 ENABLE을 따른다. */
  readTick() {
    return (this.enabled ? TICK_ENABLE | TICK_RUNNING : 0) | this.cycles;
  }

  /** TICK을 쓴다. ENABLE과 CYCLES만 받고 RUNNING·COUNT(읽기 전용)는 무시한다. */
  writeTick(value: number) {
    this.enabled = !!(value & TICK_ENABLE);
    this.cycles = value & TICK_CYCLES_MASK;
    this.refresh();
  }

  /** ENABLE·CYCLES·clk_ref로 박자 주파수(Hz)를 계산한다. CYCLES가 0이면 공칭 1 µs다. */
  private computeFrequency() {
    if (!this.enabled) {
      return 0;
    }
    if (this.cycles === 0) {
      return NOMINAL_TICK_FREQUENCY;
    }
    return this.clocks.frequency('ref') / this.cycles;
  }

  /** 바뀐 시각까지 센 박자를 반영한다. 1박자 미만 경과는 버리고 새 주파수로 이어 센다. */
  private refresh() {
    const next = this.computeFrequency();
    if (next === this.hz) {
      return;
    }
    this.sync();
    this.baseNanos = this.clock.nanos;
    this.hz = next;
    this.notify();
  }

  /** baseNanos 뒤 지금까지 센 정수 박자 수. */
  private elapsedTicks() {
    if (this.hz === 0) {
      return 0;
    }
    const { nanos } = this.clock;
    const exact = (Math.max(0, nanos - this.baseNanos) * this.hz) / NANOS_PER_SECOND;
    // nanos가 커지면 부동소수점 간격이 1e-6박자를 넘으므로, 허용치를 nanos 크기에 맞춰 키운다
    const epsilon = Math.max(
      TICK_EPSILON,
      (nanos * Number.EPSILON * 4 * this.hz) / NANOS_PER_SECOND,
    );
    const rounded = Math.round(exact);
    return Math.abs(exact - rounded) < epsilon ? rounded : Math.floor(exact);
  }

  /**
   * 지금까지 센 박자를 baseTicks에 반영한다.
   * 센 박자만큼만 기준 시각을 옮기므로 1박자 미만의 경과는 다음 반영에 이어진다.
   */
  private sync() {
    const ticks = this.elapsedTicks();
    if (ticks > 0) {
      this.baseTicks += ticks;
      this.baseNanos += (ticks * NANOS_PER_SECOND) / this.hz;
    }
  }

  // 리스너가 던져도 나머지를 모두 부르고, 마친 뒤 첫 예외를 다시 던진다.
  private notify() {
    let failed = false;
    let error: unknown;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (e) {
        if (!failed) {
          failed = true;
          error = e;
        }
      }
    }
    if (failed) {
      throw error;
    }
  }
}
