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
    const { rp2040, clock } = this;

    this.executeTimer = null;
    this.stopped = false;
    // dormant 동안은 명령을 실행하지 않고 시계도 진행하지 않는다(§2.11.3). 루프를 끝내고 아래 타이머로 양보한다.
    // GPIO 입력 같은 외부 쓰기가 core.dormant를 풀면 다음 타이머 실행이 이어서 달린다.
    for (let i = 0; i < 1000000 && !this.stopped && !rp2040.core.dormant; i++) {
      // CPU는 clk_sys로 동작한다. 펌웨어나 알람이 클럭을 바꾸면 다음 명령부터 반영되도록 매번 읽는다.
      // 명령 실행 전에 읽어서, 클럭을 바꾸는 명령 자체는 이전 주기로 계산한다.
      const cycleNanos = 1e9 / rp2040.clocks.frequency('sys');
      if (rp2040.core.waiting || rp2040.core.lockedUp) {
        // 알람이 없으면 시계를 진행할 시점이 없다. dormant처럼 루프를 끝내고 아래 타이머로 양보한다.
        // pending 예외(IRQ 라인, ICSR·ISPR 쓰기)가 대기를 풀거나 core.reset()이 lockup·대기를 풀면 다음 타이머 실행이 이어서 달린다.
        if (!clock.hasAlarm) {
          break;
        }
        const { nanosToNextAlarm } = clock;
        clock.tick(nanosToNextAlarm);
        i += nanosToNextAlarm / cycleNanos;
      } else {
        const cycles = rp2040.core.executeInstruction();
        clock.tick(cycles * cycleNanos);
      }
    }
    if (!this.stopped) {
      this.executeTimer = setTimeout(() => this.execute(), 0);
    }
  }

  stop() {
    this.stopped = true;
    if (this.executeTimer != null) {
      clearTimeout(this.executeTimer);
      this.executeTimer = null;
    }
  }

  get executing() {
    return !this.stopped;
  }
}
