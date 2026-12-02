import { IAlarm, IClock } from '../clock/clock.js';
import { IRQ } from '../irq.js';
import { RP2040 } from '../rp2040.js';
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

// DBGPAUSE 비트. 리셋값 0x7, 쓸 수 있는 비트는 1·2다(pico-sdk TIMER_DBGPAUSE_RESET·TIMER_DBGPAUSE_BITS).
const DBGPAUSE_DBG0 = 1 << 1;
const DBGPAUSE_DBG1 = 1 << 2;
const DBGPAUSE_WRITABLE = DBGPAUSE_DBG0 | DBGPAUSE_DBG1;
const DBGPAUSE_RESET = 0x7;
const INTR = 0x34;
const INTE = 0x38;
const INTF = 0x3c;
const INTS = 0x40;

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
  private readonly clock: IClock;
  private latchedTimeHigh = 0;
  private readonly alarms;
  private intRaw = 0;
  private intEnable = 0;
  private intForce = 0;
  // 카운터가 멈춰 있는지. PAUSE 레지스터와 디버거 정지(DBGPAUSE) 중 하나라도 멈추라고 하면 멈춘다.
  private paused = false;
  // PAUSE 레지스터에 쓴 값
  private pauseRequested = false;
  private dbgPause = DBGPAUSE_RESET;
  // 타이머 카운터(µs)는 시계(clock)와 분리해 관리한다. PAUSE로 멈출 수 있어야 하기 때문이다.
  // 실행 중: 카운터 = timeBaseMicros + (시계 µs - clockBaseMicros)
  // 정지 중: 카운터 = timeBaseMicros
  private timeBaseMicros = 0;
  private clockBaseMicros = 0;
  // TIMELW에 쓴 값. TIMEHW를 쓸 때 카운터에 함께 반영된다.
  private pendingTimeLow = 0;

  constructor(rp2040: RP2040, name: string) {
    super(rp2040, name);
    this.clock = rp2040.clock;
    this.alarms = [
      new RPTimerAlarm(
        ALARM_0,
        this.clock.createAlarm(() => this.fireAlarm(0)),
      ),
      new RPTimerAlarm(
        ALARM_1,
        this.clock.createAlarm(() => this.fireAlarm(1)),
      ),
      new RPTimerAlarm(
        ALARM_2,
        this.clock.createAlarm(() => this.fireAlarm(2)),
      ),
      new RPTimerAlarm(
        ALARM_3,
        this.clock.createAlarm(() => this.fireAlarm(3)),
      ),
    ];
  }

  /** 카운터를 0부터 다시 세고 알람을 끄고 인터럽트 레지스터를 지운다. 예약한 시계 알람도 취소한다. */
  reset() {
    for (const alarm of this.alarms) {
      this.disarmAlarm(alarm);
      alarm.targetMicros = 0;
    }
    this.latchedTimeHigh = 0;
    this.intRaw = 0;
    this.intEnable = 0;
    this.intForce = 0;
    this.pauseRequested = false;
    this.dbgPause = DBGPAUSE_RESET;
    this.pendingTimeLow = 0;
    this.timeBaseMicros = 0;
    this.clockBaseMicros = this.clockMicros;
    // 디버거 정지는 칩 리셋으로 풀리지 않으므로 리셋 직후에도 따른다
    this.paused = this.shouldPause();
    this.checkInterrupts();
  }

  get intStatus() {
    return (this.intRaw & this.intEnable) | this.intForce;
  }

  private get clockMicros() {
    return this.clock.nanos / 1000;
  }

  private get timeMicros() {
    if (this.paused) {
      return this.timeBaseMicros;
    }
    return this.timeBaseMicros + (this.clockMicros - this.clockBaseMicros);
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

      case INTR:
        return this.intRaw;
      case INTE:
        return this.intEnable;
      case INTF:
        return this.intForce;
      case INTS:
        return this.intStatus;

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
      case INTR:
        this.intRaw &= ~this.rawWriteValue;
        this.checkInterrupts();
        break;
      case INTE:
        this.intEnable = value & 0xf;
        this.checkInterrupts();
        break;
      case INTF:
        this.intForce = value & 0xf;
        this.checkInterrupts();
        break;
      default:
        super.writeUint32(offset, value);
    }
  }

  // 카운터를 주어진 값으로 바꾸고 무장된 알람을 새 카운터 기준으로 다시 건다.
  // 주의: number 정밀도 때문에 2^53 µs 이상(TIMEHW >= 2^21)은 정확히 표현되지 않는다.
  private setTime(micros: number) {
    this.timeBaseMicros = micros;
    this.clockBaseMicros = this.clockMicros;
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
    const [halted0, halted1] = this.rp2040.scheduler.debugHalted;
    return (
      this.pauseRequested ||
      (!!(this.dbgPause & DBGPAUSE_DBG0) && halted0) ||
      (!!(this.dbgPause & DBGPAUSE_DBG1) && halted1)
    );
  }

  private setPaused(paused: boolean) {
    if (paused === this.paused) {
      return;
    }
    // 현재 카운터 값을 기준점으로 고정한 뒤 상태를 바꾼다.
    this.timeBaseMicros = this.timeMicros;
    this.clockBaseMicros = this.clockMicros;
    this.paused = paused;
    this.rescheduleAlarms();
  }

  private rescheduleAlarms() {
    for (const alarm of this.alarms) {
      this.scheduleAlarm(alarm);
    }
  }

  // 무장된 알람을 현재 카운터 기준으로 시계 알람에 다시 건다.
  // 정지 중에는 카운터가 변하지 않으므로 시계 알람을 걸지 않는다.
  private scheduleAlarm(alarm: RPTimerAlarm) {
    alarm.clockAlarm.cancel();
    if (!alarm.armed || this.paused) {
      return;
    }
    // 알람은 카운터 하위 32비트와 비교된다.
    const deltaMicros = (alarm.targetMicros - this.timeMicros) >>> 0;
    alarm.clockAlarm.schedule(deltaMicros * 1000);
  }

  private fireAlarm(index: number) {
    const alarm = this.alarms[index];
    this.disarmAlarm(alarm);
    this.intRaw |= alarm.bitValue;
    this.checkInterrupts();
  }

  private checkInterrupts() {
    const { intStatus } = this;
    for (let i = 0; i < this.alarms.length; i++) {
      this.rp2040.setInterrupt(timerInterrupts[i], !!(intStatus & (1 << i)));
    }
  }

  private disarmAlarm(alarm: RPTimerAlarm) {
    alarm.clockAlarm.cancel();
    alarm.armed = false;
  }
}
