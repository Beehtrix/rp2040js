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
    const { rp2040, clock } = this;
    // dormant 동안은 명령을 실행하지 않고 시계도 진행하지 않는다(§2.11.3). 루프를 끝내고 아래 타이머로 양보한다.
    // GPIO 입력 같은 외부 쓰기가 core.dormant를 풀면 다음 타이머 실행이 이어서 달린다.
    const { scheduler } = rp2040;
    const { debugHalted, aheadNanos } = scheduler;
    const [core0, core1] = rp2040.cores;
    for (let i = 0; i < 1000000 && !this.stopped && !core0.dormant; i++) {
      // CPU는 clk_sys로 동작한다. 펌웨어나 알람이 클럭을 바꾸면 다음 명령부터 반영되도록 매번 읽는다.
      // 명령 실행 전에 읽어서, 클럭을 바꾸는 명령 자체는 이전 주기로 계산한다.
      const cycleNanos = 1e9 / rp2040.clocks.frequency('sys');
      // core1이 잠들었거나 잡혀 있고 두 코어가 시계와 같은 시각이면 단일 코어 경로를 탄다.
      // 아래 일반 경로와 결과가 같다(core-scheduler.spec의 경로 비교 시험). core1이 bootrom에서 잠든 대부분의 펌웨어에서 명령당 비용을 줄인다.
      // 조건은 scheduler.isRunnable()을 풀어 쓴 것이다. 명령마다 검사하므로 필드만 읽는다.
      if (
        (core1.waiting || core1.lockedUp || rp2040.core1Held || debugHalted[1]) &&
        aheadNanos[1] === 0 &&
        aheadNanos[0] === 0 &&
        !core0.waiting &&
        !core0.lockedUp &&
        !debugHalted[0]
      ) {
        clock.tick(core0.executeInstruction() * cycleNanos);
        continue;
      }
      const ran = scheduler.runNext(cycleNanos);
      // 시계는 실행 대상 코어 시각의 최솟값까지 진행한다. 알람은 이 진행 안에서 울린다.
      const lead = scheduler.clockLead;
      if (lead > 0) {
        scheduler.advance(lead);
        clock.tick(lead);
      } else if (!ran) {
        // 두 코어 모두 WFI·WFE 대기, lockup, 리셋 유지 중이다.
        // 알람이 없으면 시계를 진행할 시점이 없다. dormant처럼 루프를 끝내고 아래 타이머로 양보한다.
        // pending 예외(IRQ 라인, ICSR·ISPR 쓰기)가 대기를 풀거나 core.reset()이 lockup·대기를 풀면 다음 타이머 실행이 이어서 달린다.
        if (!clock.hasAlarm) {
          break;
        }
        const { nanosToNextAlarm } = clock;
        clock.tick(nanosToNextAlarm);
        i += nanosToNextAlarm / cycleNanos;
      }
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
