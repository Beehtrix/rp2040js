import { IAlarm } from '../clock/clock.js';
import { IRQ } from '../irq.js';
import { RP2040 } from '../rp2040.js';
import { InterruptRegisters } from './interrupt-registers.js';
import { BasePeripheral, Peripheral } from './peripheral.js';

const TIMEHW = 0x00;
const TIMELW = 0x04;
const TIMEHR = 0x08;
const TIMELR = 0x0c;
const TIMERAWH = 0x24;
const TIMERAWL = 0x28;
const ALARM0 = 0x10;
const ALARM1 = 0x14;
const ALARM2 = 0x18;
const ALARM3 = 0x1c;
const ARMED = 0x20;
const DBGPAUSE = 0x2c;
const PAUSE = 0x30;

// DBGPAUSE 비트. 비트 0은 예약이라 리셋값은 0x6이다. pico-sdk의 TIMER_DBGPAUSE_RESET(0x7)은 예약 비트를 포함해 따르지 않는다.
const DBGPAUSE_DBG0 = 1 << 1;
const DBGPAUSE_DBG1 = 1 << 2;
const DBGPAUSE_WRITABLE = DBGPAUSE_DBG0 | DBGPAUSE_DBG1;
const DBGPAUSE_RESET = DBGPAUSE_DBG0 | DBGPAUSE_DBG1;
// INTE·INTF·INTS는 InterruptRegisters가 INTR 다음의 표준 배치로 맡는다.
const INTR = 0x34;

const ALARM_0 = 1 << 0;
const ALARM_1 = 1 << 1;
const ALARM_2 = 1 << 2;
const ALARM_3 = 1 << 3;

const timerInterrupts = [IRQ.TIMER_0, IRQ.TIMER_1, IRQ.TIMER_2, IRQ.TIMER_3];

class RPTimerAlarm {
  armed = false;
  targetMicros = 0;

  constructor(
    readonly bitValue: number,
    readonly clockAlarm: IAlarm,
  ) {}
}

export class RPTimer extends BasePeripheral implements Peripheral {
  private readonly tickGenerator;
  private latchedTimeHigh = 0;
  private readonly alarms;
  /** 알람 0~3이 비트 0~3이고 각각 자기 IRQ 라인을 구동한다. */
  readonly interrupts = new InterruptRegisters(
    (irq, level) => this.rp2040.setInterrupt(irq, level),
    { irq: timerInterrupts, intr: INTR, bits: 0xf },
  );
  // 카운터가 멈춰 있는지. PAUSE 레지스터와 디버거 정지(DBGPAUSE) 중 하나라도 멈추라고 하면 멈춘다.
  private paused = false;
  // PAUSE 레지스터에 쓴 값
  private pauseRequested = false;
  private dbgPause = DBGPAUSE_RESET;
  // 타이머 카운터(µs)는 박자 생성기의 정수 박자 하나가 1 µs다. PAUSE로 멈출 수 있어야 하므로 박자 수와 분리해 관리한다.
  // 실행 중: 카운터 = timeBaseMicros + (박자 수 - tickBase)
  // 정지 중: 카운터 = timeBaseMicros
  // 박자 생성기가 정지(TICK.ENABLE=0)하면 박자 수가 늘지 않아 카운터도 선다.
  private timeBaseMicros = 0;
  private tickBase = 0;
  // TIMELW에 쓴 값. TIMEHW를 쓸 때 카운터에 함께 반영된다.
  private pendingTimeLow = 0;

  constructor(rp2040: RP2040, name: string) {
    super(rp2040, name);
    const { clock, tickGenerator } = rp2040;
    this.tickGenerator = tickGenerator;
    this.alarms = [
      new RPTimerAlarm(
        ALARM_0,
        clock.createAlarm(() => this.fireAlarm(0)),
      ),
      new RPTimerAlarm(
        ALARM_1,
        clock.createAlarm(() => this.fireAlarm(1)),
      ),
      new RPTimerAlarm(
        ALARM_2,
        clock.createAlarm(() => this.fireAlarm(2)),
      ),
      new RPTimerAlarm(
        ALARM_3,
        clock.createAlarm(() => this.fireAlarm(3)),
      ),
    ];
    // 박자 속도가 바뀌거나 박자가 멈추고 재개하면 대기 중인 알람 시각이 달라진다
    tickGenerator.onChange(() => this.rescheduleAlarms());
  }

  /** 카운터를 0부터 다시 세고 알람을 끄고 인터럽트 레지스터를 지운다. 예약한 시계 알람도 취소한다. */
  reset() {
    for (const alarm of this.alarms) {
      this.disarmAlarm(alarm);
      alarm.targetMicros = 0;
    }
    this.latchedTimeHigh = 0;
    this.pauseRequested = false;
    this.dbgPause = DBGPAUSE_RESET;
    this.pendingTimeLow = 0;
    this.timeBaseMicros = 0;
    this.tickBase = this.tickGenerator.ticks;
    // 디버거 정지는 칩 리셋으로 풀리지 않으므로 리셋 직후에도 따른다
    this.paused = this.shouldPause();
    this.interrupts.reset();
  }

  private get timeMicros() {
    if (this.paused) {
      return this.timeBaseMicros;
    }
    return this.timeBaseMicros + (this.tickGenerator.ticks - this.tickBase);
  }

  readUint32(offset: number) {
    const time = this.timeMicros;

    switch (offset) {
      case TIMEHR:
        return this.latchedTimeHigh;

      case TIMELR:
        this.latchedTimeHigh = Math.floor(time / 2 ** 32);
        return time >>> 0;

      case TIMERAWH:
        return Math.floor(time / 2 ** 32);

      case TIMERAWL:
        return time >>> 0;

      case ALARM0:
        return this.alarms[0].targetMicros;
      case ALARM1:
        return this.alarms[1].targetMicros;
      case ALARM2:
        return this.alarms[2].targetMicros;
      case ALARM3:
        return this.alarms[3].targetMicros;

      case PAUSE:
        return this.pauseRequested ? 1 : 0;

      case DBGPAUSE:
        return this.dbgPause;

      case ARMED:
        return (
          (this.alarms[0].armed ? this.alarms[0].bitValue : 0) |
          (this.alarms[1].armed ? this.alarms[1].bitValue : 0) |
          (this.alarms[2].armed ? this.alarms[2].bitValue : 0) |
          (this.alarms[3].armed ? this.alarms[3].bitValue : 0)
        );
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case TIMELW:
        this.pendingTimeLow = value >>> 0;
        break;
      case TIMEHW:
        this.setTime((value >>> 0) * 2 ** 32 + this.pendingTimeLow);
        break;
      case ALARM0:
      case ALARM1:
      case ALARM2:
      case ALARM3: {
        const alarmIndex = (offset - ALARM0) / 4;
        const alarm = this.alarms[alarmIndex];
        alarm.armed = true;
        alarm.targetMicros = value;
        this.scheduleAlarm(alarm);
        break;
      }
      case ARMED:
        for (const alarm of this.alarms) {
          if (this.rawWriteValue & alarm.bitValue) {
            this.disarmAlarm(alarm);
          }
        }
        break;
      case PAUSE:
        this.pauseRequested = !!(value & 1);
        this.setPaused(this.shouldPause());
        break;
      case DBGPAUSE:
        this.dbgPause = (this.dbgPause & ~DBGPAUSE_WRITABLE) | (value & DBGPAUSE_WRITABLE);
        this.setPaused(this.shouldPause());
        break;
      default:
        super.writeUint32(offset, value);
    }
  }

  // 카운터를 주어진 값으로 바꾸고 무장된 알람을 새 카운터 기준으로 다시 건다.
  // 주의: number 정밀도 때문에 2^53 µs 이상(TIMEHW >= 2^21)은 정확히 표현되지 않는다.
  private setTime(micros: number) {
    this.timeBaseMicros = micros;
    this.tickBase = this.tickGenerator.ticks;
    this.rescheduleAlarms();
  }

  /** 내부용. 코어의 디버거 정지가 바뀌면 `RP2040`이 부른다. */
  updateDebugPause() {
    this.setPaused(this.shouldPause());
  }

  /**
   * 데이터시트 §4.6.5 DBGPAUSE: DBG0·DBG1이 켜져 있으면 해당 코어가 디버그 모드인 동안 카운터를 멈춘다.
   * 디버그 모드는 디버거가 멈춘 코어(`scheduler.debugHalted`)로 본다.
   */
  private shouldPause() {
    return (
      this.pauseRequested ||
      this.rp2040.scheduler.debugPaused(
        !!(this.dbgPause & DBGPAUSE_DBG0),
        !!(this.dbgPause & DBGPAUSE_DBG1),
      )
    );
  }

  private setPaused(paused: boolean) {
    if (paused === this.paused) {
      return;
    }
    // 현재 카운터 값을 기준점으로 고정한 뒤 상태를 바꾼다.
    this.timeBaseMicros = this.timeMicros;
    this.tickBase = this.tickGenerator.ticks;
    this.paused = paused;
    this.rescheduleAlarms();
  }

  private rescheduleAlarms() {
    for (const alarm of this.alarms) {
      this.scheduleAlarm(alarm);
    }
  }

  // 무장된 알람을 현재 카운터 기준으로 시계 알람에 다시 건다.
  // 정지 중(PAUSE·DBGPAUSE, 박자 정지)에는 카운터가 변하지 않으므로 시계 알람을 걸지 않는다.
  private scheduleAlarm(alarm: RPTimerAlarm) {
    alarm.clockAlarm.cancel();
    if (!alarm.armed || this.paused) {
      return;
    }
    // 알람은 카운터 하위 32비트와 비교된다. 카운터는 정수 박자라 알람은 목표 박자의 시각에 울린다.
    const deltaMicros = (alarm.targetMicros - this.timeMicros) >>> 0;
    const nanos = this.tickGenerator.nanosUntilTick(this.tickGenerator.ticks + deltaMicros);
    if (Number.isFinite(nanos)) {
      alarm.clockAlarm.schedule(nanos);
    }
  }

  private fireAlarm(index: number) {
    const alarm = this.alarms[index];
    this.disarmAlarm(alarm);
    this.interrupts.set(alarm.bitValue);
  }

  private disarmAlarm(alarm: RPTimerAlarm) {
    alarm.clockAlarm.cancel();
    alarm.armed = false;
  }
}
