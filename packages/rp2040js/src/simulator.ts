import { SimulationClock } from './clock/simulation-clock.js';
import { IGDBTarget } from './gdb/gdb-target.js';
import { RP2040 } from './rp2040.js';

export class Simulator implements IGDBTarget {
  executeTimer: ReturnType<typeof setTimeout> | null = null;
  rp2040: RP2040;
  stopped = true;

  /** 실제 시각(ms). 실제 시간 맞춤(`realtime`)만 읽는다. 기본은 `performance.now()`다. */
  wallClock: () => number = () => performance.now();

  /**
   * 실제 시간 맞춤에서 가상 시계가 실제 시각보다 뒤처져도 되는 상한(ns). 기본 50 ms다.
   * 이보다 더 뒤처지면 넘은 시간을 버린다. 버리지 않으면 무거운 계산 뒤의 sleep이 밀린 시간만큼 짧아진다.
   * 상한 안의 밀림은 따라잡으므로 그 뒤의 가상 시간 간격이 실제로는 최대 이만큼 짧을 수 있다.
   */
  realtimeMaxLagNanos = 50_000_000;

  private realtimeEnabled = false;
  // 맞춤 기준점: 실제 시각 realtimeWallBase(ms)에 가상 시계가 realtimeSimBase(ns)였다.
  private realtimeWallBase = 0;
  private realtimeSimBase = 0;

  constructor(readonly clock = new SimulationClock()) {
    this.rp2040 = new RP2040(clock);
    this.rp2040.onBreak = () => this.stop();
  }

  /**
   * 켜면 `execute()`가 가상 시계를 실제 경과 시간보다 앞서 진행하지 않는다. 기본은 꺼져 있다.
   * - 꺼져 있으면 코어가 잠든 동안 다음 알람까지 시계를 건너뛴다. 펌웨어의 sleep이 실제로는 거의 바로 끝난다.
   * - 켜져 있으면 잠든 동안 실제 경과 시각까지만 진행한다. 명령을 실행할 때는 실제 시각을 한 명령 넘게 앞서지 않는다.
   * - 기준점은 켜는 순간과, 멈춘 뒤 다시 `execute()`하는 순간이다. 멈춘 동안의 실제 시간은 따라잡지 않는다.
   * - 실제 시각보다 느리게 도는 계산은 빨라지지 않는다. 뒤처짐은 `realtimeMaxLagNanos`까지만 따라잡는다.
   */
  get realtime() {
    return this.realtimeEnabled;
  }

  set realtime(enabled: boolean) {
    if (enabled && !this.realtimeEnabled) {
      this.resetRealtimeBase();
    }
    this.realtimeEnabled = enabled;
  }

  execute() {
    this.executeTimer = null;
    if (this.stopped && this.realtimeEnabled) {
      this.resetRealtimeBase();
    }
    this.stopped = false;
    try {
      this.runLoop();
    } catch (e) {
      // 다음 실행을 예약하지 못했으므로 멈춘 상태로 둔다. 실행 중으로 남으면 GDB 서버가 execute()를 다시 부르지 않는다.
      this.stopped = true;
      throw e;
    }
    if (!this.stopped) {
      this.executeTimer = setTimeout(() => this.execute(), 0);
    }
  }

  /** 명령을 최대 1,000,000개 실행한다. 멈추거나 실행할 것이 없으면 일찍 끝난다. */
  private runLoop() {
    if (this.realtimeEnabled) {
      this.runRealtimeLoop();
      return;
    }
    const { clock } = this;
    const { scheduler } = this.rp2040;
    for (let budget = 1000000; budget > 0 && !this.stopped;) {
      const used = scheduler.executeNext(clock);
      if (used === 0) {
        break;
      }
      budget -= used;
    }
  }

  /** `runLoop()`와 같지만 가상 시계가 지금의 실제 시각에 맞는 시각에 닿으면 일찍 끝난다. */
  private runRealtimeLoop() {
    const { clock } = this;
    const { scheduler } = this.rp2040;
    const until = this.realtimeTarget();
    for (let budget = 1000000; budget > 0 && !this.stopped && clock.nanos < until;) {
      const used = scheduler.executeNext(clock, until);
      if (used === 0) {
        break;
      }
      budget -= used;
    }
  }

  /** 지금의 실제 시각에 맞는 가상 시각(ns). 뒤처짐이 상한을 넘으면 기준점을 옮겨 넘은 시간을 버린다. */
  private realtimeTarget() {
    const now = this.wallClock();
    const target = this.realtimeSimBase + (now - this.realtimeWallBase) * 1e6;
    const limit = this.clock.nanos + this.realtimeMaxLagNanos;
    if (target <= limit) {
      return target;
    }
    this.realtimeWallBase = now;
    this.realtimeSimBase = limit;
    return limit;
  }

  private resetRealtimeBase() {
    this.realtimeWallBase = this.wallClock();
    this.realtimeSimBase = this.clock.nanos;
  }

  stop() {
    this.stopped = true;
    if (this.executeTimer != null) {
      clearTimeout(this.executeTimer);
      this.executeTimer = null;
    }
  }

  get debug() {
    return this.rp2040.debug;
  }

  get executing() {
    return !this.stopped;
  }
}
