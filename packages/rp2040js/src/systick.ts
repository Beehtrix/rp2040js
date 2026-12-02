// SysTick 타이머 한 개의 카운터, 만료 판정, SYST_* 레지스터 규칙을 가진다.
// 코어마다 `RPPPB`가 하나씩 소유하고 레지스터 접근을 넘긴다. 규칙은 docs/design/13-systick.md에 있다.
import type { IAlarm, IClock } from './clock/clock.js';
import type { TickSource } from './tick-generator.js';

const CSR_ENABLE = 1 << 0;
const CSR_TICKINT = 1 << 1;
const CSR_CLKSOURCE = 1 << 2;
const CSR_COUNTFLAG = 1 << 16;

/** SYST_RVR와 SYST_CVR가 쓰는 비트 마스크(24비트) */
const COUNTER_MASK = 0xffffff;
const RESET_COUNTER = 0xffffff;
const NANOS_PER_SECOND = 1e9;

/**
 * 경과 시각을 tick 수로 바꿀 때 부동소수점 오차를 받아 주는 허용치(tick 단위).
 * 정확히 N tick 뒤인 시각이 N - 1e-12처럼 계산돼 N-1로 내림되는 일을 막는다.
 */
const TICK_EPSILON = 1e-6;

/** SYST_CALIB 값. TENMS 0x270f, SKEW 0, NOREF 0이다. */
export const SYSTICK_CALIB = 0x0000270f;

export interface SysTickOptions {
  /** 알람과 현재 시각을 주는 가상 시계 */
  clock: IClock;

  /** CLKSOURCE=0일 때 세는 기준 tick(§4.6.1.1의 1 µs tick)의 공급원. 박자 생성기다. */
  reference: TickSource;

  /** CLKSOURCE=1일 때 세는 프로세서 클록의 주파수(Hz). 0이면 카운터가 멈춘다. */
  processorFrequency: number;

  /** 카운터가 1에서 0이 될 때 TICKINT가 켜져 있으면 부르는 콜백 */
  onException: () => void;
}

export class SysTick {
  private readonly clock: IClock;
  private readonly reference: TickSource;
  private readonly onException: () => void;
  private readonly alarm: IAlarm;

  private processorHz: number;
  private enabled = false;
  private tickInt = false;
  private clkSource = false;
  private countFlag = false;
  private reload = RESET_COUNTER;

  // baseNanos 시각(CLKSOURCE=0이면 기준 tick 수 baseTicks)의 CVR 값. 그 뒤 경과 tick은 읽을 때 계산한다.
  private current = RESET_COUNTER;
  private baseNanos = 0;
  private baseTicks = 0;

  // 알람이 울릴 때까지 셀 tick 수. 상태를 바꾸는 쪽이 알람을 다시 잡으므로 항상 지금 상태 기준이다.
  private scheduledTicks = 0;

  constructor(options: SysTickOptions) {
    this.clock = options.clock;
    this.reference = options.reference;
    this.processorHz = options.processorFrequency;
    this.onException = options.onException;
    this.alarm = this.clock.createAlarm(this.handleAlarm);
    this.rebase();
    // 기준 tick의 속도가 바뀌거나 멈추면 만료 시각이 달라진다. 센 tick 수는 정수라 그대로 이어진다.
    this.reference.onChange(() => {
      if (!this.clkSource) {
        this.sync();
        this.schedule();
      }
    });
  }

  /** SYST_CSR, SYST_RVR, SYST_CVR를 리셋값으로 돌리고 알람을 지운다. COUNTFLAG도 0이 된다(표 89). */
  reset() {
    this.alarm.cancel();
    this.enabled = false;
    this.tickInt = false;
    this.clkSource = false;
    this.countFlag = false;
    this.reload = RESET_COUNTER;
    this.current = RESET_COUNTER;
    this.rebase();
  }

  /** 프로세서 클록 주파수(Hz). CLKSOURCE=1인 동안 바뀐 시점의 CVR에서 새 주파수로 이어서 센다. */
  set processorFrequency(hz: number) {
    if (hz === this.processorHz) {
      return;
    }
    this.sync();
    this.processorHz = hz;
    if (this.clkSource) {
      this.rebase();
      this.schedule();
    }
  }

  /** SYST_CSR를 읽는다. COUNTFLAG를 지운다. */
  readCsr() {
    this.sync();
    const value =
      (this.countFlag ? CSR_COUNTFLAG : 0) |
      (this.clkSource ? CSR_CLKSOURCE : 0) |
      (this.tickInt ? CSR_TICKINT : 0) |
      (this.enabled ? CSR_ENABLE : 0);
    this.countFlag = false;
    return value;
  }

  /** SYST_CSR를 쓴다. COUNTFLAG(비트 16)는 읽기 전용이라 무시한다. */
  writeCsr(value: number) {
    this.sync();
    const enabled = !!(value & CSR_ENABLE);
    const clkSource = !!(value & CSR_CLKSOURCE);
    this.tickInt = !!(value & CSR_TICKINT);
    if (enabled !== this.enabled || clkSource !== this.clkSource) {
      this.enabled = enabled;
      this.clkSource = clkSource;
      this.rebase();
    }
    this.schedule();
  }

  readRvr() {
    return this.reload;
  }

  /** SYST_RVR를 쓴다. 24비트로 자르고, 진행 중인 주기가 아니라 다음 재장전부터 적용한다. */
  writeRvr(value: number) {
    this.sync();
    this.reload = value & COUNTER_MASK;
    this.schedule();
  }

  readCvr() {
    this.sync();
    return this.current;
  }

  /** SYST_CVR를 쓴다. 쓴 값과 관계없이 CVR과 COUNTFLAG를 지운다. */
  writeCvr(_value: number) {
    this.sync();
    this.current = 0;
    this.countFlag = false;
    this.rebase();
    this.schedule();
  }

  readCalib() {
    return SYSTICK_CALIB;
  }

  /**
   * 지금 시각을 세기 시작하는 기준으로 삼는다.
   * CLKSOURCE=1은 1 tick 미만의 경과를 버린다. CLKSOURCE=0은 다음 기준 tick 경계부터 센다.
   */
  private rebase() {
    this.baseNanos = this.clock.nanos;
    this.baseTicks = this.reference.ticks;
  }

  /** 카운터가 도는 중이면 true. ENABLE이 꺼졌거나 프로세서 클록이 0 Hz이면 false다. 기준 tick이 멈춘 경우는 tick이 늘지 않는 것으로 처리한다. */
  private get running() {
    return this.enabled && (!this.clkSource || this.processorHz > 0);
  }

  /** baseNanos(CLKSOURCE=0이면 baseTicks) 뒤 지금까지 센 tick 수. */
  private elapsedTicks() {
    if (!this.running) {
      return 0;
    }
    if (!this.clkSource) {
      return Math.max(0, this.reference.ticks - this.baseTicks);
    }
    const exact =
      (Math.max(0, this.clock.nanos - this.baseNanos) * this.processorHz) / NANOS_PER_SECOND;
    const rounded = Math.round(exact);
    return Math.abs(exact - rounded) < TICK_EPSILON ? rounded : Math.floor(exact);
  }

  /**
   * 지금까지 센 tick을 카운터에 반영한다.
   * 센 tick만큼만 기준 시각을 옮기므로 1 tick 미만의 경과는 다음 반영에 이어진다.
   */
  private sync() {
    const ticks = this.elapsedTicks();
    if (ticks > 0) {
      this.advance(ticks);
      this.schedule();
    }
  }

  /** 기준 시각을 ticks만큼 옮기고 카운터에 반영한다. 만료가 있으면 COUNTFLAG를 세우고 TICKINT면 알린다. */
  private advance(ticks: number) {
    if (this.clkSource) {
      this.baseNanos += (ticks * NANOS_PER_SECOND) / this.processorHz;
    } else {
      this.baseTicks += ticks;
    }
    if (this.countDown(ticks) > 0) {
      this.countFlag = true;
      if (this.tickInt) {
        this.onException();
      }
    }
  }

  /**
   * 카운터를 ticks만큼 세어 CVR을 갱신하고 만료(1에서 0이 된 횟수)를 돌려준다.
   * 0에서 RELOAD로 재장전하는 tick은 만료가 아니다. 주기는 RELOAD + 1 tick이다.
   * RELOAD가 0이면 재장전 뒤 0에서 더 내려가지 않으므로 만료가 없다.
   */
  private countDown(ticks: number) {
    let expirations = 0;
    let remaining = ticks;
    if (this.current > 0) {
      if (remaining < this.current) {
        this.current -= remaining;
        return 0;
      }
      remaining -= this.current;
      this.current = 0;
      expirations = 1;
    }
    if (remaining === 0 || this.reload === 0) {
      return expirations;
    }
    const period = this.reload + 1;
    expirations += Math.floor(remaining / period);
    this.current = this.reload - ((remaining - 1) % period);
    return expirations;
  }

  /** 다음 만료까지 셀 tick 수. 만료가 없으면 null이다. */
  private ticksToNextExpiration() {
    if (this.current > 0) {
      return this.current;
    }
    return this.reload === 0 ? null : this.reload + 1;
  }

  /** 다음 만료 시각에 알람을 잡는다. 도는 중이 아니거나 만료가 없으면 알람을 지운다. */
  private schedule() {
    this.alarm.cancel();
    if (!this.running) {
      return;
    }
    const ticks = this.ticksToNextExpiration();
    if (ticks === null) {
      return;
    }
    this.scheduledTicks = ticks;
    if (this.clkSource) {
      const dueNanos = this.baseNanos + (ticks * NANOS_PER_SECOND) / this.processorHz;
      this.alarm.schedule(Math.max(0, dueNanos - this.clock.nanos));
      return;
    }
    // 기준 tick이 멈춰 있으면 Infinity라 알람을 잡지 않는다. 다시 돌면 onChange가 잡는다.
    const nanos = this.reference.nanosUntilTick(this.baseTicks + ticks);
    if (Number.isFinite(nanos)) {
      this.alarm.schedule(nanos);
    }
  }

  // 시각에서 tick을 다시 계산하지 않고 잡아 둔 tick 수만큼 센다. 부동소수점 오차로 한 tick 모자라지 않는다.
  private handleAlarm = () => {
    this.advance(this.scheduledTicks);
    this.schedule();
  };
}
