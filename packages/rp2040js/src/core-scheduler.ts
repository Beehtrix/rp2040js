import type { SimulationClock } from './clock/simulation-clock.js';
import type { CortexM0Core } from './cortex-m0-core.js';
import type { RP2040 } from './rp2040.js';

/**
 * 두 코어를 명령 단위로 번갈아 실행하는 순서. 계약은 `docs/design/06-multicore.md`의 "실행 순서"다.
 *
 * 코어마다 시계보다 앞선 시간(`aheadNanos`)을 둔다. 가장 뒤처진 실행 대상 코어가 명령 하나를 실행하고,
 * 시계를 `clockLead`만큼 진행한 뒤 `advance()`로 코어 시각을 줄인다. 이 걸음을 `executeNext()`가 묶는다.
 * core1이 실행 대상이 아니면 명령마다 `cycles × clk_sys 주기`만큼 진행해 단일 코어 때와 같다.
 *
 * 시계를 진행하는 쪽은 `executeNext()`뿐이다. `step()`·`stepAlone()`은 코어 시각만 줄이고 시계는 진행하지 않는다.
 */
export class CoreScheduler {
  private readonly core0: CortexM0Core;
  private readonly core1: CortexM0Core;

  constructor(private readonly rp2040: RP2040) {
    [this.core0, this.core1] = rp2040.cores;
  }

  private readonly halted = [false, false];

  /**
   * 코어마다 시계보다 앞선 시간(ns). 인덱스는 `core.index`다.
   * 명령을 실행하면 늘고, 시계가 진행하면 그만큼 준다. 코어 리셋은 `resetCoreTime()`으로 0으로 돌린다.
   */
  readonly aheadNanos = new Float64Array(2);

  /** `core`가 리셋됐다. 잠들거나 잡혀 있던 동안의 시간을 몰아서 실행하지 않도록 코어 시각을 0으로 돌린다. */
  resetCoreTime(core: CortexM0Core) {
    this.aheadNanos[core.index] = 0;
  }

  /**
   * 디버거가 멈춰 둔 코어. 인덱스는 `core.index`다. true인 코어는 실행 대상이 아니다. 바꾸려면 `setDebugHalted()`를 쓴다.
   * GDB 서버가 한 스레드만 계속 실행할 때(`vCont;c:N`) 나머지 코어를 멈추는 데 쓴다. 칩 리셋으로 풀리지 않는다.
   */
  get debugHalted(): readonly boolean[] {
    return this.halted;
  }

  /** `core`를 디버거 정지 상태로 두거나 푼다. watchdog의 `PAUSE_DBG0`·`PAUSE_DBG1`과 TIMER의 `DBGPAUSE`가 이 상태를 따른다. */
  setDebugHalted(core: CortexM0Core, halted: boolean) {
    if (this.halted[core.index] !== halted) {
      this.halted[core.index] = halted;
      this.rp2040.debugHaltChanged();
    }
  }

  /**
   * 디버거가 멈춘 코어 때문에 카운터를 멈춰야 하는지 본다. watchdog `CTRL.PAUSE_DBG0`·`PAUSE_DBG1`(§4.7.6)과
   * TIMER `DBGPAUSE.DBG0`·`DBG1`(§4.6.5)이 부른다.
   * @param pause0 core0이 디버그 모드일 때 멈추도록 켜져 있다
   * @param pause1 core1이 디버그 모드일 때 멈추도록 켜져 있다
   */
  debugPaused(pause0: boolean, pause1: boolean) {
    return (pause0 && this.halted[0]) || (pause1 && this.halted[1]);
  }

  /** 디버거가 멈추지 않았고, PSM·bootrom이 잡아 두지 않았고, WFI·WFE 대기와 lockup이 아닌 코어. chip dormant는 부르는 쪽이 본다. */
  isRunnable(core: CortexM0Core) {
    if (core.waiting || core.lockedUp || this.halted[core.index]) {
      return false;
    }
    return core.index === 0 || !this.rp2040.core1Held;
  }

  /**
   * 실행 대상 중 `aheadNanos`가 가장 작은 코어가 명령 하나를 실행한다. 같으면 core0이 먼저다(§2.3.1.3과 같은 우선).
   * 실행한 코어를 돌려준다. 실행 대상이 없으면 null이다.
   * @param cycleNanos 명령 시작 시점의 clk_sys 주기(ns)
   */
  runNext(cycleNanos: number) {
    const { core0, core1 } = this;
    const run0 = this.isRunnable(core0);
    const run1 = this.isRunnable(core1);
    let core: CortexM0Core;
    if (run0 && (!run1 || this.aheadNanos[0] <= this.aheadNanos[1])) {
      core = core0;
    } else if (run1) {
      core = core1;
    } else {
      return null;
    }
    this.run(core, cycleNanos);
    return core;
  }

  /**
   * `core`가 명령 하나를 실행하고 그 코어 시각을 늘린다. 실행 대상인지는 부르는 쪽이 본다.
   * `runNext`와 GDB의 한 코어 단계 실행(`rp2040.stepAlone`)이 쓴다.
   */
  run(core: CortexM0Core, cycleNanos: number) {
    const { core0, core1 } = this;
    const other = core === core0 ? core1 : core0;
    const otherWasRunnable = this.isRunnable(other);
    const cycles = core.executeInstruction();
    this.aheadNanos[core.index] += cycles * cycleNanos;
    // 이 명령(SEV, FIFO 쓰기, PSM 해제 등)이 다른 코어를 깨웠으면 그 코어는 이 명령이 끝난 시각부터 실행한다.
    // 설계 문서 "실행 순서"의 계약이고, 단일 코어 빠른 경로가 tick 뒤에 깨우는 것과 같은 결과다.
    if (!otherWasRunnable && this.isRunnable(other)) {
      this.aheadNanos[other.index] = Math.max(
        this.aheadNanos[other.index],
        this.aheadNanos[core.index],
      );
    }
  }

  /**
   * 실행 한 걸음: 실행할 코어가 명령 하나를 실행하고 시계를 진행한다. `Simulator`의 실행 루프가 부른다.
   * 실행 대상이 없으면 다음 시계 알람까지 시계를 진행한다. chip dormant 중에는 명령도 시계도 진행하지 않는다(§2.11.3).
   * @param clock 진행할 시계. `IClock`에는 시계를 진행하는 메서드가 없어 `Simulator`가 가진 `SimulationClock`을 받는다.
   * @param untilNanos 실행 대상이 없을 때 시계를 진행할 상한(시계 시각, ns). 다음 알람이 더 뒤거나 알람이 없으면 여기까지 진행한다.
   *   명령을 실행할 때는 쓰지 않는다. 실제 시간 맞춤(`Simulator.realtime`)이 잠든 동안 실제 시각을 앞지르지 않게 한다.
   * @returns 소비한 예산. 명령 하나는 1이고, 건너뛴 시간은 그 시간 동안 실행했을 명령 수만큼 더한다.
   *   0이면 더 진행할 것이 없다는 뜻이다. 부르는 쪽은 루프를 끝내고 호스트에 양보한다.
   */
  executeNext(clock: SimulationClock, untilNanos = Infinity) {
    const { core0, core1, aheadNanos, halted, rp2040 } = this;
    // dormant 동안은 명령을 실행하지 않고 시계도 진행하지 않는다. GPIO 입력 같은 외부 쓰기가 dormant를 풀면
    // 다음 호출이 이어서 달린다.
    if (core0.dormant) {
      return 0;
    }
    // CPU는 clk_sys로 동작한다. 펌웨어나 알람이 클럭을 바꾸면 다음 명령부터 반영되도록 매번 읽는다.
    // 명령 실행 전에 읽어서, 클럭을 바꾸는 명령 자체는 이전 주기로 계산한다.
    const cycleNanos = 1e9 / rp2040.clocks.frequency('sys');
    // core1이 잠들었거나 잡혀 있고 두 코어가 시계와 같은 시각이면 단일 코어 경로를 탄다.
    // 아래 일반 경로와 결과가 같다(core-scheduler.spec의 경로 비교 시험). core1이 bootrom에서 잠든 대부분의 펌웨어에서 명령당 비용을 줄인다.
    // 조건은 isRunnable()을 풀어 쓴 것이다. 명령마다 검사하므로 필드만 읽는다.
    if (
      (core1.waiting || core1.lockedUp || rp2040.core1Held || halted[1]) &&
      aheadNanos[1] === 0 &&
      aheadNanos[0] === 0 &&
      !core0.waiting &&
      !core0.lockedUp &&
      !halted[0]
    ) {
      clock.tick(core0.executeInstruction() * cycleNanos);
      return 1;
    }
    const ran = this.runNext(cycleNanos);
    // 시계는 실행 대상 코어 시각의 최솟값까지 진행한다. 알람은 이 진행 안에서 울린다.
    const lead = this.clockLead;
    if (lead > 0) {
      this.advance(lead);
      clock.tick(lead);
    } else if (!ran) {
      // 두 코어 모두 WFI·WFE 대기, lockup, 리셋 유지 중이다.
      // pending 예외(IRQ 라인, ICSR·ISPR 쓰기)가 대기를 풀거나 core.reset()이 lockup·대기를 풀면 다음 호출이 이어서 달린다.
      // untilNanos에 이미 닿았으면 진행하지 않는다. 다음 호출이 상한을 올리면 이어서 달린다.
      const room = untilNanos - clock.nanos;
      if (room <= 0) {
        return 0;
      }
      // 알람이 없으면 상한이 없는 한 시계를 진행할 시점이 없다. 양보한다.
      // 상한이 있으면 실제 시간이 흐른 것이므로 상한까지 진행한다.
      if (!clock.hasAlarm && room === Infinity) {
        return 0;
      }
      const skipped = clock.hasAlarm ? Math.min(clock.nanosToNextAlarm, room) : room;
      clock.tick(skipped);
      return 1 + skipped / cycleNanos;
    }
    return 1;
  }

  /**
   * 단계 실행(`step`, `stepAlone`)이 `core`를 실행할 수 있는지 본다.
   * chip dormant 중에는 클록이 멈춰 있고, 리셋으로 잡혀 있는 core1과 디버거가 멈춘 코어는 실행하지 않는다.
   */
  private canStep(core: CortexM0Core) {
    if (this.rp2040.core.dormant) {
      return false;
    }
    if (core.index !== 0 && this.rp2040.core1Held) {
      return false;
    }
    return !this.halted[core.index];
  }

  /**
   * `core`가 명령 하나를 실행할 때까지 실행 순서를 진행한다. 그 사이 다른 코어의 차례가 오면 그 코어도 실행한다.
   * 시계는 진행하지 않는다. `RP2040.step()`이 부른다.
   * `core`가 실행 대상이 아니면(WFI·WFE·lockup) 그 코어의 `executeInstruction()`을 한 번 부른다.
   */
  step(core: CortexM0Core) {
    if (!this.canStep(core)) {
      return;
    }
    if (!this.isRunnable(core)) {
      core.executeInstruction();
      return;
    }
    const cycleNanos = 1e9 / this.rp2040.clocks.frequency('sys');
    for (;;) {
      const ran = this.runNext(cycleNanos);
      // 시계 대신 코어 시각만 줄여 두 코어의 앞선 정도를 유지한다
      this.advance(this.clockLead);
      // 다른 코어가 core를 재우거나 잡았으면(예: PSM FRCE_OFF.PROC1) 더 기다리지 않는다
      if (ran === core || ran === null || !this.isRunnable(core)) {
        return;
      }
    }
  }

  /**
   * `core`만 명령 하나를 실행한다. 다른 코어는 멈춰 있다. 시계는 진행하지 않는다. `RP2040.stepAlone()`이 부른다.
   * `core`가 실행 대상이 아니면(WFI·WFE·lockup) 그 코어의 `executeInstruction()`을 한 번 부른다.
   */
  stepAlone(core: CortexM0Core) {
    if (!this.canStep(core)) {
      return;
    }
    if (!this.isRunnable(core)) {
      core.executeInstruction();
      return;
    }
    this.run(core, 1e9 / this.rp2040.clocks.frequency('sys'));
    this.advance(this.clockLead);
  }

  /**
   * 시계를 진행할 양(ns). 실행 대상이거나 아직 시계보다 앞선 코어의 `aheadNanos` 최솟값이다. 없으면 0이다.
   * 막 잠든 코어도 자기 시각까지는 시계를 붙잡는다. WFI 명령 자체의 사이클이 단일 코어 때처럼 시계에 들어간다.
   */
  get clockLead() {
    let lead = Infinity;
    for (const core of this.rp2040.cores) {
      if (this.aheadNanos[core.index] > 0 || this.isRunnable(core)) {
        lead = Math.min(lead, this.aheadNanos[core.index]);
      }
    }
    return lead === Infinity ? 0 : lead;
  }

  /** 시계가 `nanos`만큼 진행했다. 코어 시각을 그만큼 줄이고 0 아래로는 내리지 않는다. */
  advance(nanos: number) {
    for (const core of this.rp2040.cores) {
      this.aheadNanos[core.index] = Math.max(0, this.aheadNanos[core.index] - nanos);
    }
  }
}
