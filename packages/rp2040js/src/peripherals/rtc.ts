import { IAlarm } from '../clock/clock.js';
import { IRQ } from '../irq.js';
import { RP2040 } from '../rp2040.js';
import { BasePeripheral, Peripheral } from './peripheral.js';

const RTC_CLKDIV_M1 = 0x00;
const RTC_SETUP0 = 0x04;
const RTC_SETUP1 = 0x08;
const RTC_CTRL = 0x0c;
const IRQ_SETUP_0 = 0x10;
const IRQ_SETUP_1 = 0x14;
const RTC_RTC1 = 0x18;
const RTC_RTC0 = 0x1c;
const RTC_INTR = 0x20;
const RTC_INTE = 0x24;
const RTC_INTF = 0x28;
const RTC_INTS = 0x2c;

const CLKDIV_M1_MASK = 0xffff;

const RTC_ENABLE_BITS = 0x01;
const RTC_ACTIVE_BITS = 0x2;
const RTC_LOAD_BITS = 0x10;

// IRQ_SETUP_0(표 578). MATCH_ACTIVE(29)는 읽기 전용이라 저장하지 않는다.
const IRQ_SETUP_0_MATCH_ACTIVE = 1 << 29;
const IRQ_SETUP_0_MATCH_ENA = 1 << 28;
const IRQ_SETUP_0_YEAR_ENA = 1 << 26;
const IRQ_SETUP_0_MONTH_ENA = 1 << 25;
const IRQ_SETUP_0_DAY_ENA = 1 << 24;
const IRQ_SETUP_0_MASK = 0x17ffff1f;
// IRQ_SETUP_1(표 579)
const IRQ_SETUP_1_DOTW_ENA = 1 << 31;
const IRQ_SETUP_1_HOUR_ENA = 1 << 30;
const IRQ_SETUP_1_MIN_ENA = 1 << 29;
const IRQ_SETUP_1_SEC_ENA = 1 << 28;
const IRQ_SETUP_1_MASK = 0xf71f3f3f;

// 일치하는 시각을 찾는 탐색 단계 수 상한. 한 단계는 월·일·시·분·초 경계 하나로 옮기는 것이다.
// 일치하는 시각이 있는 알람은 이 안에서 찾는다. 2월 29일과 요일을 함께 맞추는 알람도 약 1,200단계다.
// 일치하는 시각이 없는 알람이 보는 기간은 필드에 따라 다르다. 2월 30일은 약 500년, 25시는 약 2년이다.
const MAX_MATCH_SEARCH_STEPS = 20000;

const SETUP_0_YEAR_SHIFT = 12;
const SETUP_0_YEAR_MASK = 0xfff;
const SETUP_0_MONTH_SHIFT = 8;
const SETUP_0_MONTH_MASK = 0xf;
const SETUP_0_DAY_SHIFT = 0;
const SETUP_0_DAY_MASK = 0x1f;

const SETUP_1_DOTW_SHIFT = 24;
const SETUP_1_DOTW_MASK = 0x7;
const SETUP_1_HOUR_SHIFT = 16;
const SETUP_1_HOUR_MASK = 0x1f;
const SETUP_1_MIN_SHIFT = 8;
const SETUP_1_MIN_MASK = 0x3f;
const SETUP_1_SEC_SHIFT = 0;
const SETUP_1_SEC_MASK = 0x3f;

const RTC_0_YEAR_SHIFT = 12;
const RTC_0_YEAR_MASK = 0xfff;
const RTC_0_MONTH_SHIFT = 8;
const RTC_0_MONTH_MASK = 0xf;
const RTC_0_DAY_SHIFT = 0;
const RTC_0_DAY_MASK = 0x1f;

const RTC_1_DOTW_SHIFT = 24;
const RTC_1_DOTW_MASK = 0x7;
const RTC_1_HOUR_SHIFT = 16;
const RTC_1_HOUR_MASK = 0x1f;
const RTC_1_MIN_SHIFT = 8;
const RTC_1_MIN_MASK = 0x3f;
const RTC_1_SEC_SHIFT = 0;
const RTC_1_SEC_MASK = 0x3f;

/** 알람 일치에 쓰는 필드. enable가 꺼진 필드는 undefined다. */
interface AlarmFields {
  year?: number;
  month?: number;
  day?: number;
  dotw?: number;
  hour?: number;
  min?: number;
  sec?: number;
}

type MatchUnit = 'sec' | 'min' | 'hour' | 'day' | 'month' | 'year';

// 시각은 시간대 없이 달력으로만 다룬다. UTC 달력을 쓰면 서머타임 때문에 알람이 건너뛰거나 두 번 일치하지 않는다.
function utcMillis(year: number, month: number, day: number, hour = 0, min = 0, sec = 0) {
  const date = new Date(0);
  // 100년 미만의 연도도 1900년대로 바뀌지 않도록 setUTCFullYear를 쓴다.
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, min, sec, 0);
  return date.getTime();
}

export class RP2040RTC extends BasePeripheral implements Peripheral {
  setup0 = 0;
  setup1 = 0;
  ctrl = 0;
  clkdivM1 = 0;
  baseline = new Date(utcMillis(2021, 1, 1));
  baselineNanos = 0;

  /**
   * 펌웨어가 LOAD한 요일에서 달력으로 계산한 요일을 뺀 값.
   * RTC는 요일을 날짜에서 계산하지 않고 하루마다 올리기만 한다(§4.8.1.1).
   */
  private dotwOffset = 0;

  private irqSetup0 = 0;
  private irqSetup1 = 0;
  private intRaw = false;
  private intEnable = false;
  private intForce = false;
  private readonly alarm: IAlarm;

  constructor(rp2040: RP2040, name: string) {
    super(rp2040, name);
    this.alarm = rp2040.clock.createAlarm(() => this.updateAlarm());
  }

  /** 레지스터와 알람을 리셋값으로 돌리고 예약한 알람을 취소한다. 시각 기준점은 생성 직후 값으로 돌린다. */
  reset() {
    this.alarm.cancel();
    this.setup0 = 0;
    this.setup1 = 0;
    this.ctrl = 0;
    this.clkdivM1 = 0;
    this.baseline = new Date(utcMillis(2021, 1, 1));
    this.baselineNanos = Math.floor(this.rp2040.clock.nanos);
    this.dotwOffset = 0;
    this.irqSetup0 = 0;
    this.irqSetup1 = 0;
    this.intRaw = false;
    this.intEnable = false;
    this.intForce = false;
    this.updateInterrupt();
  }

  /** RTC가 센 경과 초 수. 하위 초는 버린다. */
  private get elapsedSeconds() {
    return Math.floor((this.rp2040.clock.nanos - this.baselineNanos) / 1e9);
  }

  private get nowMillis() {
    return this.baseline.getTime() + this.elapsedSeconds * 1000;
  }

  /** date 시각의 요일. 0이 일요일이다. */
  private dotwAt(date: Date) {
    return (date.getUTCDay() + this.dotwOffset) % 7;
  }

  private get intStatus() {
    return (this.intRaw && this.intEnable) || this.intForce;
  }

  private get matchEnabled() {
    return !!(this.irqSetup0 & IRQ_SETUP_0_MATCH_ENA);
  }

  private get alarmFields(): AlarmFields {
    const { irqSetup0: s0, irqSetup1: s1 } = this;
    return {
      year: s0 & IRQ_SETUP_0_YEAR_ENA ? (s0 >> 12) & 0xfff : undefined,
      month: s0 & IRQ_SETUP_0_MONTH_ENA ? (s0 >> 8) & 0xf : undefined,
      day: s0 & IRQ_SETUP_0_DAY_ENA ? s0 & 0x1f : undefined,
      dotw: s1 & IRQ_SETUP_1_DOTW_ENA ? (s1 >> 24) & 0x7 : undefined,
      hour: s1 & IRQ_SETUP_1_HOUR_ENA ? (s1 >> 16) & 0x1f : undefined,
      min: s1 & IRQ_SETUP_1_MIN_ENA ? (s1 >> 8) & 0x3f : undefined,
      sec: s1 & IRQ_SETUP_1_SEC_ENA ? s1 & 0x3f : undefined,
    };
  }

  private matches(millis: number, fields: AlarmFields) {
    const date = new Date(millis);
    return (
      (fields.year === undefined || fields.year === date.getUTCFullYear()) &&
      (fields.month === undefined || fields.month === date.getUTCMonth() + 1) &&
      (fields.day === undefined || fields.day === date.getUTCDate()) &&
      (fields.dotw === undefined || fields.dotw === this.dotwAt(date)) &&
      (fields.hour === undefined || fields.hour === date.getUTCHours()) &&
      (fields.min === undefined || fields.min === date.getUTCMinutes()) &&
      (fields.sec === undefined || fields.sec === date.getUTCSeconds())
    );
  }

  /** enable된 필드 중 가장 작은 단위. 일치 구간의 길이가 이 단위다. 필드가 없으면 null이다. */
  private finestUnit(fields: AlarmFields): MatchUnit | null {
    if (fields.sec !== undefined) return 'sec';
    if (fields.min !== undefined) return 'min';
    if (fields.hour !== undefined) return 'hour';
    if (fields.day !== undefined || fields.dotw !== undefined) return 'day';
    if (fields.month !== undefined) return 'month';
    if (fields.year !== undefined) return 'year';
    return null;
  }

  /** millis가 속한 단위의 다음 단위가 시작하는 시각 */
  private nextBoundary(unit: MatchUnit, millis: number) {
    switch (unit) {
      case 'sec':
        return millis + 1000;
      case 'min':
        return millis - (millis % 60_000) + 60_000;
      case 'hour':
        return millis - (millis % 3_600_000) + 3_600_000;
      case 'day':
        return millis - (millis % 86_400_000) + 86_400_000;
      case 'month': {
        const date = new Date(millis);
        return utcMillis(date.getUTCFullYear(), date.getUTCMonth() + 2, 1);
      }
      case 'year':
        return utcMillis(new Date(millis).getUTCFullYear() + 1, 1, 1);
    }
  }

  /** startMillis 이후 처음 일치하는 시각. 일치하는 시각이 없으면 null이다. */
  private findMatch(startMillis: number, fields: AlarmFields) {
    let millis = startMillis;
    for (let step = 0; step < MAX_MATCH_SEARCH_STEPS; step++) {
      const date = new Date(millis);
      if (fields.year !== undefined && fields.year !== date.getUTCFullYear()) {
        if (date.getUTCFullYear() > fields.year) {
          return null;
        }
        millis = utcMillis(fields.year, 1, 1);
      } else if (fields.month !== undefined && fields.month !== date.getUTCMonth() + 1) {
        millis = this.nextBoundary('month', millis);
      } else if (
        (fields.day !== undefined && fields.day !== date.getUTCDate()) ||
        (fields.dotw !== undefined && fields.dotw !== this.dotwAt(date))
      ) {
        millis = this.nextBoundary('day', millis);
      } else if (fields.hour !== undefined && fields.hour !== date.getUTCHours()) {
        millis = this.nextBoundary('hour', millis);
      } else if (fields.min !== undefined && fields.min !== date.getUTCMinutes()) {
        millis = this.nextBoundary('min', millis);
      } else if (fields.sec !== undefined && fields.sec !== date.getUTCSeconds()) {
        millis += 1000;
      } else {
        return millis;
      }
    }
    return null;
  }

  /**
   * INTR을 현재 시각으로 다시 계산하고 다음 변화 시각에 가상 시계 알람을 예약한다.
   *
   * INTR은 래치가 아니라 수준이다. MATCH_ENA가 켜져 있고 현재 시각이 알람과 일치하는 동안 서 있다(§4.8.3).
   * SDK의 rtc_irq_handler가 알람을 끄는 것으로 인터럽트를 지우는 것도 같은 이유다.
   * 일치 구간은 enable된 필드 중 가장 작은 단위 하나만큼 이어진다. 그 구간이 끝나는 시각과 다음 일치 시각에 다시 계산한다.
   */
  private updateAlarm() {
    this.alarm.cancel();
    const fields = this.alarmFields;
    const nowMillis = this.nowMillis;
    const matching = this.matchEnabled && this.matches(nowMillis, fields);
    this.setIntRaw(matching);
    if (!this.matchEnabled) {
      return;
    }
    const unit = this.finestUnit(fields);
    // 필드가 모두 꺼져 있으면 항상 일치한다. 바뀌는 시각이 없다.
    if (unit === null) {
      return;
    }
    const nextMillis = matching
      ? this.nextBoundary(unit, nowMillis)
      : this.findMatch(this.nextBoundary('sec', nowMillis), fields);
    if (nextMillis === null) {
      return;
    }
    const nextNanos = this.baselineNanos + (nextMillis - this.baseline.getTime()) * 1e6;
    this.alarm.schedule(nextNanos - this.rp2040.clock.nanos);
  }

  private setIntRaw(value: boolean) {
    this.intRaw = value;
    this.updateInterrupt();
  }

  private updateInterrupt() {
    this.rp2040.setInterrupt(IRQ.RTC, this.intStatus);
  }

  readUint32(offset: number) {
    const date = new Date(this.nowMillis);
    switch (offset) {
      case RTC_CLKDIV_M1:
        return this.clkdivM1;
      case RTC_SETUP0:
        return this.setup0;
      case RTC_SETUP1:
        return this.setup1;
      case RTC_CTRL:
        return this.ctrl;
      case IRQ_SETUP_0:
        // MATCH_ACTIVE는 MATCH_ENA가 clk_rtc 영역에 닿은 뒤에 켜진다(§4.8.4). 지연 없이 바로 따른다고 가정한다.
        return this.irqSetup0 | (this.matchEnabled ? IRQ_SETUP_0_MATCH_ACTIVE : 0);
      case IRQ_SETUP_1:
        return this.irqSetup1;
      case RTC_RTC1:
        return (
          ((date.getUTCFullYear() & RTC_0_YEAR_MASK) << RTC_0_YEAR_SHIFT) |
          (((date.getUTCMonth() + 1) & RTC_0_MONTH_MASK) << RTC_0_MONTH_SHIFT) |
          ((date.getUTCDate() & RTC_0_DAY_MASK) << RTC_0_DAY_SHIFT)
        );
      case RTC_RTC0:
        return (
          ((this.dotwAt(date) & RTC_1_DOTW_MASK) << RTC_1_DOTW_SHIFT) |
          ((date.getUTCHours() & RTC_1_HOUR_MASK) << RTC_1_HOUR_SHIFT) |
          ((date.getUTCMinutes() & RTC_1_MIN_MASK) << RTC_1_MIN_SHIFT) |
          ((date.getUTCSeconds() & RTC_1_SEC_MASK) << RTC_1_SEC_SHIFT)
        );
      case RTC_INTR:
        return this.intRaw ? 1 : 0;
      case RTC_INTE:
        return this.intEnable ? 1 : 0;
      case RTC_INTF:
        return this.intForce ? 1 : 0;
      case RTC_INTS:
        return this.intStatus ? 1 : 0;
      default:
        break;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case RTC_CLKDIV_M1:
        this.clkdivM1 = value & CLKDIV_M1_MASK;
        break;
      case RTC_SETUP0:
        this.setup0 = value;
        break;
      case RTC_SETUP1:
        this.setup1 = value;
        break;
      case IRQ_SETUP_0:
        this.irqSetup0 = value & IRQ_SETUP_0_MASK;
        this.updateAlarm();
        break;
      case IRQ_SETUP_1:
        this.irqSetup1 = (value & IRQ_SETUP_1_MASK) >>> 0;
        this.updateAlarm();
        break;
      case RTC_INTR:
        // 읽기 전용이다.
        break;
      case RTC_INTE:
        this.intEnable = !!(value & 1);
        this.updateInterrupt();
        break;
      case RTC_INTF:
        this.intForce = !!(value & 1);
        this.updateInterrupt();
        break;
      case RTC_CTRL:
        // Though RTC_LOAD_BITS is type SC and should be cleared on next cycle, pico-sdk write
        // RTC_LOAD_BITS & RTC_ENABLE_BITS seperatly.
        // https://github.com/raspberrypi/pico-sdk/blob/master/src/rp2_common/hardware_rtc/rtc.c#L76-L80
        if (value & RTC_LOAD_BITS) {
          this.ctrl |= RTC_LOAD_BITS;
        }
        if (value & RTC_ENABLE_BITS) {
          this.ctrl |= RTC_ENABLE_BITS;
          this.ctrl |= RTC_ACTIVE_BITS;
          if (this.ctrl & RTC_LOAD_BITS) {
            const year = (this.setup0 >> SETUP_0_YEAR_SHIFT) & SETUP_0_YEAR_MASK;
            const month = (this.setup0 >> SETUP_0_MONTH_SHIFT) & SETUP_0_MONTH_MASK;
            const day = (this.setup0 >> SETUP_0_DAY_SHIFT) & SETUP_0_DAY_MASK;
            const hour = (this.setup1 >> SETUP_1_HOUR_SHIFT) & SETUP_1_HOUR_MASK;
            const min = (this.setup1 >> SETUP_1_MIN_SHIFT) & SETUP_1_MIN_MASK;
            const sec = (this.setup1 >> SETUP_1_SEC_SHIFT) & SETUP_1_SEC_MASK;
            const dotw = (this.setup1 >> SETUP_1_DOTW_SHIFT) & SETUP_1_DOTW_MASK;
            this.baseline = new Date(utcMillis(year, month, day, hour, min, sec));
            this.dotwOffset = (dotw - this.baseline.getUTCDay() + 7) % 7;
            // 초 경계(baselineNanos + n·1e9)를 정수 나노초로 둔다.
            // 소수 나노초면 반올림 때문에 알람 시각에 이전 초로 계산할 수 있다.
            // 그러면 같은 시각에 알람을 다시 예약해 가상 시계가 멈춘다.
            this.baselineNanos = Math.floor(this.rp2040.clock.nanos);
            this.ctrl &= ~RTC_LOAD_BITS;
            // 시각이 바뀌었으므로 알람 일치를 다시 계산한다.
            this.updateAlarm();
          }
        } else {
          this.ctrl &= ~RTC_ENABLE_BITS;
          this.ctrl &= ~RTC_ACTIVE_BITS;
        }
        break;
      default:
        super.writeUint32(offset, value);
    }
  }
}
