// DMA 채널 하나의 전송 시퀀스(트리거부터 완료·중단까지)의 수명 규칙을 가진다.
// 남은 전송 수, 전송 알람, BUSY 상태를 소유한다. 레지스터 저장과 실제 데이터 이동은 채널(`RPDMAChannel`)이 맡고,
// 이 모듈은 채널이 넘긴 함수만 부른다. `RP2040`과 `RPDMA`를 가져오지 않는다.
// 규칙은 docs/design/16-dma-sequence.md에 있다.
import type { IAlarm, IClock } from './clock/clock.js';

export interface DMASequenceOptions {
  /** 전송 알람을 만드는 가상 시계 */
  clock: IClock;

  /** CTRL.EN이 켜졌는지 */
  enabled: () => boolean;

  /**
   * 데이터를 한 번 옮긴다. 성공하면 true이고 남은 전송 수는 모듈이 줄인다.
   * false는 채널이 버스 오류로 그 전송을 하지 못했다는 뜻이다. 모듈은 개수를 줄이지 않고 멈춘다.
   * 오류 비트와 인터럽트는 채널이 올린다.
   */
  moveOne: () => boolean;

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
  /** start·abort·reset마다 1씩 오른다. 전송 중에 시퀀스가 바뀌었는지 알아보는 데 쓴다. */
  private generation = 0;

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
   * `count`가 0이어도 BUSY를 켜고, 0 ns 뒤 알람에서 전송 없이 완료한다. 같은 호출 안에서는 끝내지 않는다.
   * 길이 0 채널끼리 체인하면 호출이 끝없이 쌓이기 때문이다.
   */
  start(count: number) {
    if (!this.options.enabled() || this.running) {
      return;
    }
    this.generation++;
    this.running = true;
    this.remainingCount = count;
    this.reschedule();
  }

  /**
   * 알람을 상태에 맞게 다시 건다. CTRL을 다시 썼거나 DREQ가 올랐을 때 부른다.
   * 알람은 BUSY이고 EN이 켜졌고 남은 전송 수가 1 이상일 때만 건다. 그 밖에는 지운다.
   * 예외는 남은 전송 수가 0인 BUSY 시퀀스(길이 0 트리거)다. 완료를 0 ns 뒤로 건다.
   * 남은 전송 수가 1 이상이어도 `nextDelay()`가 `null`이면 DREQ를 기다리므로 알람을 지운다.
   */
  reschedule() {
    if (!this.running || !this.options.enabled()) {
      this.alarm.cancel();
    } else if (this.remainingCount === 0) {
      this.alarm.schedule(0);
    } else {
      this.scheduleNext();
    }
  }

  /** 시퀀스를 멈추고 BUSY를 끈다. 남은 전송 수를 0으로 지우고 인터럽트와 체인은 내지 않는다. */
  abort() {
    this.generation++;
    this.running = false;
    this.remainingCount = 0;
    this.alarm.cancel();
  }

  /** 알람을 지우고 Idle로 돌아가 남은 전송 수를 0으로 만든다. */
  reset() {
    this.generation++;
    this.alarm.cancel();
    this.running = false;
    this.remainingCount = 0;
  }

  private scheduleNext() {
    const delay = this.options.nextDelay();
    if (delay === null) {
      this.alarm.cancel();
    } else {
      this.alarm.schedule(delay);
    }
  }

  /**
   * 전송 알람이다. 남은 전송이 있으면 한 번 옮긴다. 마지막이거나 길이 0이면 완료한다.
   * 완료 순서는 BUSY 해제, onComplete(인터럽트, 체인 시작)다.
   * `moveOne()`이 false이면 개수를 줄이지 않고 알람을 지운 채 BUSY를 끄고 멈춘다. `onComplete()`는 부르지 않는다.
   */
  private handleAlarm = () => {
    if (this.remainingCount > 0) {
      const generation = this.generation;
      const moved = this.options.moveOne();
      if (this.generation !== generation) {
        // moveOne 안에서 중단·리셋되거나 새 시퀀스가 시작됐다. 이 전송은 옛 시퀀스의 것이라
        // 새 시퀀스의 카운터를 줄이지 않는다. 새 시퀀스의 알람은 start가 이미 걸었다.
        return;
      }
      if (!moved) {
        // 버스 오류. 실패한 전송은 남은 전송 수에 그대로 남는다. moveOne 안에서 reschedule이 건 알람도 지운다.
        this.alarm.cancel();
        this.running = false;
        return;
      }
      this.remainingCount--;
      if (this.remainingCount > 0) {
        // moveOne 안에서 EN이 꺼졌으면 알람을 걸지 않고 일시정지한다.
        this.reschedule();
        return;
      }
    }
    // moveOne 안에서 CTRL 쓰기나 DREQ 상승이 reschedule을 불렀으면 알람이 남아 있다.
    // 지우지 않으면 Idle에서 알람이 울려 완료가 한 번 더 일어난다.
    this.alarm.cancel();
    this.running = false;
    this.options.onComplete();
  };
}
