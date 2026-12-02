import { AlarmCallback, IAlarm, IClock } from './clock.js';

type ClockEventCallback = () => void;

export class ClockAlarm implements IAlarm {
  next: ClockAlarm | null = null;
  nanos: number = 0;
  scheduled = false;

  constructor(
    private readonly clock: SimulationClock,
    readonly callback: AlarmCallback,
  ) {}

  schedule(deltaNanos: number): void {
    if (this.scheduled) {
      this.cancel();
    }
    this.clock.linkAlarm(deltaNanos, this);
  }

  cancel(): void {
    this.clock.unlinkAlarm(this);
    this.scheduled = false;
  }
}

export class SimulationClock implements IClock {
  private nextAlarm: ClockAlarm | null = null;

  private nanosCounter = 0;

  constructor(readonly frequency = 125e6) {}

  get nanos() {
    return this.nanosCounter;
  }

  get micros() {
    return this.nanos / 1000;
  }

  createAlarm(callback: ClockEventCallback) {
    return new ClockAlarm(this, callback);
  }

  linkAlarm(nanos: number, alarm: ClockAlarm) {
    alarm.nanos = this.nanos + nanos;
    let alarmListItem = this.nextAlarm;
    let lastItem = null;
    // 같은 시각의 알람은 예약한 순서대로 울린다(FIFO). 그래서 schedule(0)으로 다시 예약한
    // DMA 채널은 이미 기다리던 채널 뒤에 서고, 같은 시각의 채널들이 번갈아 돈다.
    while (alarmListItem && alarmListItem.nanos <= alarm.nanos) {
      lastItem = alarmListItem;
      alarmListItem = alarmListItem.next;
    }
    if (lastItem) {
      lastItem.next = alarm;
      alarm.next = alarmListItem;
    } else {
      this.nextAlarm = alarm;
      alarm.next = alarmListItem;
    }
    alarm.scheduled = true;
    return alarm;
  }

  unlinkAlarm(alarm: ClockAlarm) {
    let alarmListItem = this.nextAlarm;
    if (!alarmListItem) {
      return false;
    }
    let lastItem = null;
    while (alarmListItem) {
      if (alarmListItem === alarm) {
        if (lastItem) {
          lastItem.next = alarmListItem.next;
        } else {
          this.nextAlarm = alarmListItem.next;
        }
        return true;
      }
      lastItem = alarmListItem;
      alarmListItem = alarmListItem.next;
    }
    return false;
  }

  tick(deltaNanos: number) {
    const targetNanos = this.nanosCounter + deltaNanos;
    let alarm = this.nextAlarm;
    while (alarm && alarm.nanos <= targetNanos) {
      this.nextAlarm = alarm.next;
      this.nanosCounter = alarm.nanos;
      alarm.callback();
      alarm = this.nextAlarm;
    }
    this.nanosCounter = targetNanos;
  }

  /** 예약된 알람이 있는지 알려준다. `nanosToNextAlarm`은 알람이 없을 때와 지금 울릴 알람이 있을 때 모두 0이다. */
  get hasAlarm() {
    return this.nextAlarm !== null;
  }

  get nanosToNextAlarm() {
    if (this.nextAlarm) {
      return this.nextAlarm.nanos - this.nanos;
    }
    return 0;
  }
}
