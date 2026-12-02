import { SimulationClock } from './clock/simulation-clock.js';
import { IGDBTarget } from './gdb/gdb-target.js';
import { RP2040 } from './rp2040.js';

export class Simulator implements IGDBTarget {
  executeTimer: ReturnType<typeof setTimeout> | null = null;
  rp2040: RP2040;
  stopped = true;

  constructor(readonly clock = new SimulationClock()) {
    this.rp2040 = new RP2040(clock);
    this.rp2040.onBreak = () => this.stop();
  }

  execute() {
    this.executeTimer = null;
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
