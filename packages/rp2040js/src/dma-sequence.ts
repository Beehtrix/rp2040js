// DMA 채널 하나의 전송 시퀀스(트리거부터 완료·중단까지)의 수명 규칙을 가진다.
// 남은 전송 수, 전송 알람, BUSY 상태를 소유한다. 레지스터 저장과 실제 데이터 이동은 채널(`RPDMAChannel`)이 맡고,
// 이 모듈은 채널이 넘긴 함수만 부른다. `RP2040`과 `RPDMA`를 가져오지 않는다.
import type { IAlarm, IClock } from './clock/clock.js';

export interface DMASequenceOptions {
  /** 전송 알람을 만드는 가상 시계 */
  clock: IClock;

  /** CTRL.EN이 켜졌는지 */
  enabled: () => boolean;

  /** 데이터를 한 번 옮긴다. 남은 전송 수는 모듈이 줄인다. */
  moveOne: () => void;

  /** 다음 전송까지 남은 시간(ns). 0은 바로 전송, `null`은 DREQ를 기다린다는 뜻이다. */
  nextDelay: () => number | null;

  /** 시퀀스가 끝났을 때 부른다. BUSY는 이미 꺼져 있다. 완료 인터럽트와 체인 시작을 맡는다. */
  onComplete: () => void;
}

export class DMASequence {
  private readonly options: DMASequenceOptions;
  private readonly alarm: IAlarm;
  private running = false;
  private remainingCount = 0;

  constructor(options: DMASequenceOptions) {
    this.options = options;
    this.alarm = options.clock.createAlarm(this.handleAlarm);
  }

  /** CTRL.BUSY. 시퀀스가 진행 중이거나 일시정지 상태이면 true다. */
  get busy() {
    return this.running;
  }

  /** 남은 전송 수 */
  get remaining() {
    return this.remainingCount;
  }

  /**
   * 새 시퀀스를 `count`번 전송으로 시작한다. EN이 꺼졌거나 이미 BUSY이면 무시한다.
   * 이어서 첫 전송을 예약한다.
   */
  start(count: number) {
    if (!this.options.enabled() || this.running) {
      return;
    }
    this.running = true;
    this.remainingCount = count;
    if (this.remainingCount) {
      this.scheduleNext();
    }
  }

  /** CTRL을 다시 썼거나 DREQ가 올랐을 때 알람을 상태에 맞게 다시 건다. EN이 꺼졌으면 알람을 지운다. */
  reschedule() {
    if (!this.options.enabled()) {
      this.alarm.cancel();
    } else if (this.running) {
      this.scheduleNext();
    }
  }

  /** 시퀀스를 멈추고 BUSY를 끈다. */
  abort() {
    this.running = false;
    this.alarm.cancel();
  }

  /** 알람을 지우고 Idle로 돌아가 남은 전송 수를 0으로 만든다. */
  reset() {
    this.alarm.cancel();
    this.running = false;
    this.remainingCount = 0;
  }

  private scheduleNext() {
    const delay = this.options.nextDelay();
    if (delay !== null) {
      this.alarm.schedule(delay);
    }
  }

  private handleAlarm = () => {
    this.options.moveOne();
    this.remainingCount--;
    if (this.remainingCount > 0) {
      this.scheduleNext();
    } else {
      this.running = false;
      this.options.onComplete();
    }
  };
}
