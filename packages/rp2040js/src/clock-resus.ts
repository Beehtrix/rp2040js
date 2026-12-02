// clk_sys 소스가 멈췄을 때 clk_ref로 되돌리는 클록 복구(RESUS)의 상태와 규칙을 가진다.
// RESUS_CTRL 저장값, RESUSSED, 강제 플래그, TIMEOUT 윈도우 알람을 소유한다.
// 멈춤 판정과 clk_sys 주파수 반영은 `RPClocks`가 맡고, 이 모듈은 주입받은 함수만 부른다.
// `RP2040`과 `RPClocks`를 가져오지 않는다. 규칙은 docs/design/17-clock-resus.md에 있다.
import type { IAlarm, IClock } from './clock/clock.js';

// CLK_SYS_RESUS_CTRL 필드(데이터시트 표 238)
const CTRL_TIMEOUT_MASK = 0xff;
const CTRL_ENABLE = 1 << 8;
const CTRL_FRCE = 1 << 12;
const CTRL_CLEAR = 1 << 16;
const CTRL_MASK = CTRL_TIMEOUT_MASK | CTRL_ENABLE | CTRL_FRCE | CTRL_CLEAR;
const CTRL_RESET = 0xff;

const NANOS_PER_SECOND = 1e9;

export interface ClockResusOptions {
  /** 윈도우 알람을 만드는 가상 시계 */
  clock: IClock;

  /** clk_sys의 소스가 멈췄고 clk_ref로 되살릴 수 있는지 */
  isStopped: () => boolean;

  /** clk_ref 주파수(Hz). 윈도우가 열릴 때 한 번 읽는다. */
  refFrequency: () => number;

  /** RESUSSED나 강제 플래그가 바뀐 뒤 부른다. 새 값은 `resussed`·`forced`로 읽는다. */
  onChange: () => void;
}

export class ClockResus {
  private readonly options: ClockResusOptions;
  private readonly alarm: IAlarm;
  private ctrl = CTRL_RESET;
  private resussedFlag = false;
  private forcedFlag = false;
  // TIMEOUT 윈도우가 열려 알람이 걸려 있는지
  private windowOpen = false;

  constructor(options: ClockResusOptions) {
    this.options = options;
    this.alarm = options.clock.createAlarm(this.handleAlarm);
  }

  /** RESUS_STATUS.RESUSSED. clk_sys가 clk_ref로 강제 전환된 적이 있고 CLEAR로 지우지 않았다. */
  get resussed() {
    return this.resussedFlag;
  }

  /** clk_sys가 쓴 SRC와 관계없이 clk_ref에서 나오는 중인지 */
  get forced() {
    return this.forcedFlag;
  }

  /** RESUS_CTRL 읽기 값. 쓴 값을 그대로 돌려준다. */
  read() {
    return this.ctrl;
  }

  /**
   * RESUS_CTRL 쓰기. 윈도우를 지우고 그 시각부터 다시 판정한다.
   * CLEAR=1이면 RESUSSED와 강제 플래그를 지운다. 그 뒤 FRCE나 멈춤이 남아 있으면 다시 발동한다.
   */
  write(value: number) {
    this.change(() => {
      this.ctrl = (value & CTRL_MASK) >>> 0;
      this.closeWindow();
      if (this.ctrl & CTRL_CLEAR) {
        this.resussedFlag = false;
        this.forcedFlag = false;
      }
      this.settle();
    });
  }

  /** 멈춤 판정에 쓰는 상태(소스, dormant, clk_sys·clk_ref 선택)가 바뀐 뒤 부른다. */
  evaluate() {
    this.change(() => this.settle());
  }

  /** 레지스터와 상태를 리셋값으로 되돌리고 윈도우를 취소한다. 알리지 않는다. */
  reset() {
    this.closeWindow();
    this.ctrl = CTRL_RESET;
    this.resussedFlag = false;
    this.forcedFlag = false;
  }

  private get enabled() {
    return !!(this.ctrl & CTRL_ENABLE);
  }

  /** `action` 전후로 RESUSSED나 강제 플래그가 달라졌으면 알린다. */
  private change(action: () => void) {
    const resussed = this.resussedFlag;
    const forced = this.forcedFlag;
    action();
    if (resussed !== this.resussedFlag || forced !== this.forcedFlag) {
      this.options.onChange();
    }
  }

  /**
   * 지금 상태에서 윈도우를 열거나 닫고, 발동 조건이 이미 충족됐으면 발동한다.
   * - ENABLE=0: 새 발동을 막는다. 이미 선 RESUSSED·강제 플래그는 그대로 둔다.
   * - FRCE=1: 멈춤과 TIMEOUT 없이 발동한다.
   * - 이미 발동했으면 윈도우를 열지 않는다. CLEAR 전에는 다시 발동하지 않는다.
   * - 멈춤이 시작되면 윈도우를 연다. 이미 열려 있으면 마감을 유지한다. 멈춤이 끝나면 닫는다.
   */
  private settle() {
    if (!this.enabled) {
      this.closeWindow();
    } else if (this.ctrl & CTRL_FRCE) {
      this.fire();
    } else if (this.forcedFlag) {
      this.closeWindow();
    } else if (this.options.isStopped()) {
      this.openWindow();
    } else {
      this.closeWindow();
    }
  }

  private openWindow() {
    if (this.windowOpen) {
      return;
    }
    this.windowOpen = true;
    const timeout = this.ctrl & CTRL_TIMEOUT_MASK;
    this.alarm.schedule((timeout * NANOS_PER_SECOND) / this.options.refFrequency());
  }

  private closeWindow() {
    this.windowOpen = false;
    this.alarm.cancel();
  }

  private fire() {
    this.resussedFlag = true;
    this.forcedFlag = true;
  }

  /** 윈도우가 끝났다. 그 시각까지 멈춤이 이어졌으면 발동한다. */
  private handleAlarm = () => {
    this.windowOpen = false;
    if (this.enabled && this.options.isStopped()) {
      this.change(() => this.fire());
    }
  };
}
