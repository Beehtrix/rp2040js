import { IClock } from '../clock/clock.js';

export enum TimerMode {
  Increment,
  Decrement,
  ZigZag,
}

/**
 * ZigZag 모드의 한 주기에 해당하는 raw 카운터 값의 개수.
 * 데이터시트 §4.5.2.6: phase-correct 주기는 (TOP + 1) × 2 사이클이다.
 * raw 0..TOP은 올라가는 구간, TOP+1..2*TOP+1은 내려가는 구간이다. TOP과 0은 각각 두 사이클씩 머문다.
 */
function zigZagPeriod(top: number) {
  return (top + 1) * 2;
}

export class Timer32 {
  private baseValue = 0;
  private baseNanos = 0;
  private topValue = 0xffffffff;
  private prescalerValue = 1;
  private timerMode = TimerMode.Increment;
  private enabled = true;
  readonly listeners: (() => void)[] = [];

  constructor(
    readonly clock: IClock,
    private baseFreq: number,
  ) {}

  reset() {
    this.baseNanos = this.clock.nanos;
    this.baseValue = 0;
    this.updated();
  }

  set(value: number, zigZagDown = false) {
    this.baseValue = zigZagDown ? this.topValue * 2 + 1 - value : value;
    this.baseNanos = this.clock.nanos;
    this.updated();
  }

  /**
   * Advances the counter by the given amount. Note that this will
   * decrease the counter if the timer is running in Decrement mode.
   *
   * @param delta The value to add to the counter. Can be negative.
   * @returns 카운터가 앞으로 가다 한 주기를 넘어 raw 0으로 돌아왔으면 true. 시간이 흘러 생기는 wrap은
   *   알람이 알리지만, advance()로 건너뛴 wrap은 알람이 놓치므로 호출자가 직접 처리해야 한다.
   *   뒤로 가서 0을 지나 TOP으로 돌아가는 경우는 wrap이 아니다.
   */
  advance(delta: number) {
    const before = this.rawCounter;
    this.baseValue += delta;
    let wrapped = false;
    if (this.topValue !== 0xffffffff) {
      // Keep the base value in range, so that retarding past 0 wraps around to the top
      const topModulo =
        this.timerMode === TimerMode.ZigZag ? zigZagPeriod(this.topValue) : this.topValue + 1;
      this.baseValue = ((this.baseValue % topModulo) + topModulo) % topModulo;
      wrapped = delta > 0 && before + delta >= topModulo;
    }
    this.updated();
    return wrapped;
  }

  get rawCounter() {
    const { baseFreq, prescalerValue, baseNanos, baseValue, enabled, timerMode } = this;
    if (!baseFreq || !prescalerValue || !enabled) {
      return this.baseValue;
    }
    const zigzag = timerMode == TimerMode.ZigZag;
    const ticks = ((this.clock.nanos - baseNanos) / 1e9) * (baseFreq / prescalerValue);
    const topModulo = zigzag ? zigZagPeriod(this.topValue) : this.topValue + 1;
    const delta = timerMode == TimerMode.Decrement ? topModulo - (ticks % topModulo) : ticks;
    let currentValue = Math.round(baseValue + delta);
    if (this.topValue != 0xffffffff) {
      currentValue %= topModulo;
    }
    return currentValue;
  }

  /** ZigZag 모드에서 카운터가 내려가는 구간에 있으면 true다. */
  get countingDown() {
    return this.timerMode === TimerMode.ZigZag && this.rawCounter > this.topValue;
  }

  /**
   * 기준 시각을 옮길 때 이어서 셀 위치.
   * ZigZag 모드는 raw 값을 써서 내려가는 방향을 유지한다.
   */
  private get resumeValue() {
    return this.timerMode === TimerMode.ZigZag ? this.rawCounter : this.counter;
  }

  get counter() {
    let currentValue = this.rawCounter;
    if (this.timerMode == TimerMode.ZigZag && currentValue > this.topValue) {
      currentValue = this.topValue * 2 + 1 - currentValue;
    }
    return currentValue >>> 0;
  }

  get top() {
    return this.topValue;
  }

  set top(value: number) {
    const { counter, countingDown } = this;
    this.topValue = value;
    if (counter <= value) {
      this.set(counter, countingDown);
    } else {
      this.set(0);
    }
  }

  get frequency() {
    return this.baseFreq;
  }

  set frequency(value: number) {
    this.baseValue = this.resumeValue;
    this.baseNanos = this.clock.nanos;
    this.baseFreq = value;
    this.updated();
  }

  get prescaler() {
    return this.prescalerValue;
  }

  set prescaler(value: number) {
    this.baseValue = this.resumeValue;
    this.baseNanos = this.clock.nanos;
    this.enabled = this.prescalerValue !== 0;
    this.prescalerValue = value;
    this.updated();
  }

  toNanos(cycles: number) {
    const { baseFreq, prescalerValue } = this;
    return (cycles * 1e9) / (baseFreq / prescalerValue);
  }

  get enable() {
    return this.enabled;
  }

  set enable(value: boolean) {
    if (value !== this.enabled) {
      if (value) {
        this.baseNanos = this.clock.nanos;
      } else {
        this.baseValue = this.resumeValue;
      }
      this.enabled = value;
      this.updated();
    }
  }

  get mode() {
    return this.timerMode;
  }

  set mode(value: TimerMode) {
    if (this.timerMode !== value) {
      const { counter } = this;
      this.timerMode = value;
      this.set(counter);
    }
  }

  private updated() {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export class Timer32PeriodicAlarm {
  private targetValue = 0;
  private enabled = false;
  private clockAlarm;

  /**
   * @param zigZagDown true이면 ZigZag 모드에서 카운터가 내려가다 target보다 작아지는 시점(카운터 = target - 1)에
   *   알람을 낸다. false이면 카운터가 올라가다 target과 같아지는 시점에 낸다. 다른 모드에서는 무시한다.
   */
  constructor(
    readonly timer: Timer32,
    readonly callback: () => void,
    readonly zigZagDown = false,
  ) {
    this.clockAlarm = this.timer.clock.createAlarm(this.handleAlarm);
    timer.listeners.push(this.update);
  }

  get enable() {
    return this.enabled;
  }

  set enable(value: boolean) {
    if (value !== this.enabled) {
      this.enabled = value;
      if (value && this.timer.enable) {
        this.schedule();
      } else {
        this.cancel();
      }
    }
  }

  get target() {
    return this.targetValue;
  }

  set target(value: number) {
    if (value === this.targetValue) {
      return;
    }
    this.targetValue = value;
    if (this.enabled && this.timer.enable) {
      this.cancel();
      this.schedule();
    }
  }

  handleAlarm = () => {
    this.callback();
    if (this.enabled && this.timer.enable) {
      this.schedule(true);
    }
  };

  update = () => {
    this.cancel();
    if (this.enabled && this.timer.enable) {
      this.schedule();
    }
  };

  /**
   * @param afterAlarm 알람이 방금 울린 뒤의 재예약이면 true. 카운터가 아직 target과 같아도 지금 다시 울리지 않고
   *   한 주기 뒤로 잡는다. false이면 지금 target과 같을 때 바로 울린다. SysTick은 CVR 0에서 켜면 바로 울려
   *   RVR을 다시 싣는 동작을 이 경로에 기대고 있다.
   */
  private schedule(afterAlarm = false) {
    const { timer, targetValue } = this;
    const { top, mode, rawCounter } = timer;
    let cycleDelta = targetValue - rawCounter;
    if (this.zigZagDown && mode !== TimerMode.ZigZag) {
      return;
    }
    if (mode === TimerMode.ZigZag) {
      if (targetValue > top || (this.zigZagDown && targetValue === 0)) {
        // 카운터가 target에 닿거나 그 아래로 내려가는 일이 없으므로 알람을 건너뛴다
        return;
      }
      const period = zigZagPeriod(top);
      const rawTarget = this.zigZagDown ? period - targetValue : targetValue;
      cycleDelta = rawTarget - rawCounter;
      if (cycleDelta <= 0) {
        cycleDelta += period;
      }
    } else if (top != 0xffffffff) {
      if (cycleDelta <= 0) {
        cycleDelta += top + 1;
      }
      if (targetValue > top) {
        // Skip alarm
        return;
      }
    }
    if (mode === TimerMode.Decrement) {
      cycleDelta = top + 1 - cycleDelta;
    }
    let cyclesToAlarm = cycleDelta >>> 0;
    if (afterAlarm && cyclesToAlarm === 0) {
      // 콜백이 카운터를 옮기지 않았다. 0으로 두면 같은 시각에 다시 울리고 SimulationClock.tick()이 끝나지 않는다.
      cyclesToAlarm = top + 1;
    }
    const nanosToAlarm = timer.toNanos(cyclesToAlarm);
    this.clockAlarm.schedule(nanosToAlarm);
  }

  private cancel() {
    this.clockAlarm.cancel();
  }
}
