import { RP2040 } from '../rp2040.js';
import { Timer32, Timer32PeriodicAlarm, TimerMode } from '../utils/timer32.js';
import { BasePeripheral, Peripheral } from './peripheral.js';

const CTRL = 0x00; // Control register
const LOAD = 0x04; // Load the watchdog timer.
const REASON = 0x08; // Logs the reason for the last reset.
const SCRATCH0 = 0x0c; // Scratch register
const SCRATCH1 = 0x10; // Scratch register
const SCRATCH2 = 0x14; // Scratch register
const SCRATCH3 = 0x18; // Scratch register
const SCRATCH4 = 0x1c; // Scratch register
const SCRATCH5 = 0x20; // Scratch register
const SCRATCH6 = 0x24; // Scratch register
const SCRATCH7 = 0x28; // Scratch register
const TICK = 0x2c; // Controls the tick generator

// CTRL bits:
const TRIGGER = 1 << 31;
const ENABLE = 1 << 30;
const PAUSE_DBG1 = 1 << 26;
const PAUSE_DBG0 = 1 << 25;
const PAUSE_JTAG = 1 << 24;
const TIME_MASK = 0xffffff;
const TIME_SHIFT = 0;

// LOAD bits
const LOAD_MASK = 0xffffff;
const LOAD_SHIFT = 0;

// REASON bits:
const FORCE = 1 << 1;
const TIMER = 1 << 0;

// errata RP2040-E1: 박자 하나에 카운터가 두 번 줄어든다. 이 보정은 이 파일에만 둔다.
const DECREMENTS_PER_TICK = 2;

export class RPWatchdog extends BasePeripheral implements Peripheral {
  readonly timer;
  readonly alarm;
  readonly scratchData = new Uint32Array(8);

  private enable = false;
  private reason = 0;
  private pauseDbg0 = true;
  private pauseDbg1 = true;
  private pauseJtag = true;

  /**
   * watchdog이 만료하거나 `CTRL.TRIGGER`가 쓰일 때 부른다. `REASON`은 부르기 전에 정해진다.
   * - 기본 처리기는 `RP2040.reset()`으로 칩을 리셋한다(데이터시트 §4.7.1). PSM·RESETS의 WDSEL 선택은 따르지 않는다.
   * - `RP2040.reset()`은 전원 인가 리셋이라 watchdog 레지스터도 지운다. 기본 처리기는 SCRATCH와 REASON을 되살린다.
   * - SCRATCH는 watchdog 리셋 뒤에도 남는다(§4.7.4). REASON은 하드웨어 리셋에서만 0이다(REASON 표 설명).
   * - 가정: CTRL·LOAD·TICK은 지운다. §4.7.1은 watchdog이 rst_n_run으로만 리셋된다고 쓰지만,
   *   만료한 카운터로 ENABLE을 남기면 리셋 직후 다시 만료한다.
   */
  onWatchdogTrigger = () => {
    this.rp2040.logger.info(this.name, 'Watchdog reset');
    const scratch = this.scratchData.slice();
    const reason = this.reason;
    this.rp2040.reset();
    this.scratchData.set(scratch);
    this.reason = reason;
  };

  // User provided
  constructor(rp2040: RP2040, name: string) {
    super(rp2040, name);
    const { tickGenerator } = rp2040;
    this.timer = new Timer32(rp2040.clock, tickGenerator.frequency * DECREMENTS_PER_TICK);
    this.timer.mode = TimerMode.Decrement;
    this.timer.enable = false;
    this.alarm = new Timer32PeriodicAlarm(this.timer, () => {
      this.reason = TIMER;
      this.onWatchdogTrigger?.();
    });
    this.alarm.target = 0;
    this.alarm.enable = false;
    tickGenerator.onChange(() => this.updateTick());
  }

  /** 전원 인가 상태로 돌린다. 카운터와 알람을 멈추고 SCRATCH·REASON도 지운다. */
  reset() {
    this.enable = false;
    this.reason = 0;
    this.pauseDbg0 = true;
    this.pauseDbg1 = true;
    this.pauseJtag = true;
    this.scratchData.fill(0);
    this.timer.enable = false;
    this.alarm.enable = false;
    this.timer.set(0);
  }

  /**
   * 박자 생성기의 주파수가 바뀌면 카운터 속도를 따라가고 돌릴지 다시 정한다.
   * 박자가 정지(0 Hz)하면 속도는 마지막 값으로 두고 카운터만 멈춘다.
   */
  private updateTick() {
    const { frequency } = this.rp2040.tickGenerator;
    if (frequency > 0) {
      this.timer.frequency = frequency * DECREMENTS_PER_TICK;
    }
    this.updateRunning();
  }

  /**
   * 카운터를 돌릴지 다시 정한다. CTRL 쓰기, 박자 생성기 변경, 코어의 디버거 정지가 바뀔 때 부른다.
   * 데이터시트 §4.7.6 CTRL: PAUSE_DBG0·PAUSE_DBG1이 켜져 있으면 해당 코어가 디버그 모드인 동안 카운터를 멈춘다.
   * PAUSE_JTAG는 모델링하지 않는다. 멈춘 카운터는 값을 유지하고 다시 돌면 그 값에서 이어 준다.
   */
  updateRunning() {
    const paused = this.rp2040.scheduler.debugPaused(this.pauseDbg0, this.pauseDbg1);
    const running = this.enable && this.rp2040.tickGenerator.frequency > 0 && !paused;
    this.timer.enable = running;
    this.alarm.enable = running;
  }

  readUint32(offset: number) {
    switch (offset) {
      case CTRL:
        return (
          (this.enable ? ENABLE : 0) |
          (this.pauseDbg0 ? PAUSE_DBG0 : 0) |
          (this.pauseDbg1 ? PAUSE_DBG1 : 0) |
          (this.pauseJtag ? PAUSE_JTAG : 0) |
          ((this.timer.counter & TIME_MASK) << TIME_SHIFT)
        );

      case REASON:
        return this.reason;

      case SCRATCH0:
      case SCRATCH1:
      case SCRATCH2:
      case SCRATCH3:
      case SCRATCH4:
      case SCRATCH5:
      case SCRATCH6:
      case SCRATCH7:
        return this.scratchData[(offset - SCRATCH0) >> 2];

      case TICK:
        return this.rp2040.tickGenerator.readTick();
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case CTRL:
        this.enable = !!(value & ENABLE);
        this.pauseDbg0 = !!(value & PAUSE_DBG0);
        this.pauseDbg1 = !!(value & PAUSE_DBG1);
        this.pauseJtag = !!(value & PAUSE_JTAG);
        this.updateRunning();
        // TRIGGER는 마지막에 처리한다. 처리기가 칩을 리셋하면 이 쓰기의 다른 필드가 리셋 뒤 상태를 덮지 않는다.
        if (value & TRIGGER) {
          this.reason = FORCE;
          this.onWatchdogTrigger?.();
        }
        break;

      case LOAD:
        this.timer.set((value >>> LOAD_SHIFT) & LOAD_MASK);
        break;

      case SCRATCH0:
      case SCRATCH1:
      case SCRATCH2:
      case SCRATCH3:
      case SCRATCH4:
      case SCRATCH5:
      case SCRATCH6:
      case SCRATCH7:
        this.scratchData[(offset - SCRATCH0) >> 2] = value;
        break;

      case TICK:
        // 박자 생성기가 바뀐 박자를 알리면 updateTick()이 카운터를 맞춘다
        this.rp2040.tickGenerator.writeTick(value);
        break;

      default:
        super.writeUint32(offset, value);
    }
  }
}
