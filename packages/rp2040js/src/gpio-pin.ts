import { WaitType } from './peripherals/pio.js';
import { RP2040 } from './rp2040.js';

export enum GPIOPinState {
  Low,
  High,
  Input,
  InputPullUp,
  InputPullDown,
  InputBusKeeper,
}

export const FUNCTION_PWM = 4;
export const FUNCTION_SIO = 5;
export const FUNCTION_PIO0 = 6;
export const FUNCTION_PIO1 = 7;

export type GPIOPinListener = (state: GPIOPinState, oldState: GPIOPinState) => void;

export function applyOverride(value: boolean, overrideType: number) {
  switch (overrideType) {
    case 0:
      return value;
    case 1:
      return !value;
    case 2:
      return false;
    case 3:
      return true;
  }
  console.error('applyOverride received invalid override type', overrideType);
  return value;
}

const IRQ_EDGE_HIGH = 1 << 3;
const IRQ_EDGE_LOW = 1 << 2;
const IRQ_LEVEL_HIGH = 1 << 1;
const IRQ_LEVEL_LOW = 1 << 0;

export class GPIOPin {
  // 외부 회로가 구동하는 값. null이면 구동하지 않는다(setInputValue(null)).
  private externalValue: boolean | null = null;
  // 직전에 해석한 pad 레벨. 외부 구동·출력·pull이 모두 없을 때(floating)와 bus keeper가 이 값을 유지한다.
  private padLevel = false;
  private lastValue = this.value;

  ctrl: number = 0x1f;
  // 데이터시트 §2.19.6.3 표 346: GPIO0~29 pad 리셋값은 0x56(IE=1, DRIVE=4 mA, PDE=1, SCHMITT=1)이다.
  // QSPI pad 리셋값은 RPPADS가 데이터시트 표 351~356 값으로 덮어쓴다.
  padValue: number = 0x56;
  irqEnableMask = 0;
  irqForceMask = 0;
  // 핀은 low로 시작하므로 리셋 직후 LEVEL_LOW가 켜져 있다(§2.19.3: 레벨 인터럽트는 핀 값을 따른다).
  irqStatus = IRQ_LEVEL_LOW;
  // 에지 검출이 비교하는 직전 입력 레벨. 핀 입력과 입력 enable을 합친 값이다.
  private irqInputLevel = false;

  private readonly listeners = new Set<GPIOPinListener>();

  constructor(
    readonly rp2040: RP2040,
    readonly index: number,
    readonly name = index.toString(),
  ) {}

  get rawInterrupt() {
    return !!((this.irqStatus & this.irqEnableMask) | this.irqForceMask);
  }

  get isSlewFast() {
    return !!(this.padValue & 1);
  }

  get schmittEnabled() {
    return !!(this.padValue & 2);
  }

  get pulldownEnabled() {
    return !!(this.padValue & 4);
  }

  get pullupEnabled() {
    return !!(this.padValue & 8);
  }

  get driveStrength() {
    return (this.padValue >> 4) & 0x3;
  }

  get inputEnable() {
    return !!(this.padValue & 0x40);
  }

  get outputDisable() {
    return !!(this.padValue & 0x80);
  }

  get functionSelect() {
    return this.ctrl & 0x1f;
  }

  get outputOverride() {
    return (this.ctrl >> 8) & 0x3;
  }

  get outputEnableOverride() {
    return (this.ctrl >> 12) & 0x3;
  }

  get inputOverride() {
    return (this.ctrl >> 16) & 0x3;
  }

  get irqOverride() {
    return (this.ctrl >> 28) & 0x3;
  }

  get rawOutputEnable() {
    const { index, rp2040, functionSelect } = this;
    const bitmask = 1 << index;
    switch (functionSelect) {
      case FUNCTION_PWM:
        return !!(rp2040.pwm.gpioDirection & bitmask);

      case FUNCTION_SIO:
        return !!(rp2040.sio.gpioOutputEnable & bitmask);

      case FUNCTION_PIO0:
        return !!(rp2040.pio[0].pinDirections & bitmask);

      case FUNCTION_PIO1:
        return !!(rp2040.pio[1].pinDirections & bitmask);

      default:
        return false;
    }
  }

  get rawOutputValue() {
    const { index, rp2040, functionSelect } = this;
    const bitmask = 1 << index;
    switch (functionSelect) {
      case FUNCTION_PWM:
        return !!(rp2040.pwm.gpioValue & bitmask);

      case FUNCTION_SIO:
        return !!(rp2040.sio.gpioValue & bitmask);

      case FUNCTION_PIO0:
        return !!(rp2040.pio[0].pinValues & bitmask);

      case FUNCTION_PIO1:
        return !!(rp2040.pio[1].pinValues & bitmask);

      default:
        return false;
    }
  }

  /**
   * pad 레벨을 정한다. 우선순위는 외부 구동 → 핀 자신의 출력 → pull → 직전 값 유지다.
   * 출력 드라이버가 켜진 동안에는 pull이 적용되지 않는다(§2.19.4).
   * PUE와 PDE가 함께 켜지면 bus keeper라 직전 값을 유지한다(§2.19.4.1).
   * pad OD는 주변장치의 OE보다 우선하므로(표 346) OD가 켜지면 출력으로 보지 않는다.
   */
  private resolvePadLevel() {
    if (this.externalValue !== null) {
      return this.externalValue;
    }
    if (this.outputEnable && !this.outputDisable) {
      return this.outputValue;
    }
    if (this.pullupEnabled !== this.pulldownEnabled) {
      return this.pullupEnabled;
    }
    return this.padLevel;
  }

  get inputValue() {
    return applyOverride(this.padLevel && this.inputEnable, this.inputOverride);
  }

  get irqValue() {
    return applyOverride(this.rawInterrupt, this.irqOverride);
  }

  /** CTRL.IRQOVER를 `raw`에 적용한다. core1 인터럽트 라인 계산에 쓴다. */
  applyIrqOverride(raw: boolean) {
    return applyOverride(raw, this.irqOverride);
  }

  get outputEnable() {
    return applyOverride(this.rawOutputEnable, this.outputEnableOverride);
  }

  get outputValue() {
    return applyOverride(this.rawOutputValue, this.outputOverride);
  }

  /**
   * Returns the STATUS register value for the pin, as outlined in section 2.19.6 of the datasheet
   */
  get status() {
    const irqToProc = this.irqValue ? 1 << 26 : 0;
    const irqFromPad = this.rawInterrupt ? 1 << 24 : 0;
    const inToPeri = this.inputValue ? 1 << 19 : 0;
    // IE는 pad의 입력 버퍼를 끈다(그림 37). INFROMPAD는 IE를 적용한 pad 입력이다.
    // INTOPERI는 여기에 INOVER를 적용한 값이다(표 285).
    const inFromPad = this.padLevel && this.inputEnable ? 1 << 17 : 0;
    const oeToPad = this.outputEnable ? 1 << 13 : 0;
    const oeFromPeri = this.rawOutputEnable ? 1 << 12 : 0;
    const outToPad = this.outputValue ? 1 << 9 : 0;
    const outFromPeri = this.rawOutputValue ? 1 << 8 : 0;
    return (
      irqToProc | irqFromPad | inToPeri | inFromPad | oeToPad | oeFromPeri | outToPad | outFromPeri
    );
  }

  get value() {
    if (this.outputEnable) {
      return this.outputValue ? GPIOPinState.High : GPIOPinState.Low;
    } else {
      // TODO: check what happens when we enable both pullup/pulldown
      // ANSWER: It is valid, see: 2.19.4.1. Bus Keeper Mode, datasheet p240
      if (this.pulldownEnabled && this.pullupEnabled) {
        // Pull high when high, pull low when low:
        return GPIOPinState.InputBusKeeper;
      } else if (this.pulldownEnabled) {
        return GPIOPinState.InputPullDown;
      } else if (this.pullupEnabled) {
        return GPIOPinState.InputPullUp;
      }
      return GPIOPinState.Input;
    }
  }

  /**
   * 외부 회로가 핀을 구동하는 값을 정한다. `null`이면 구동을 풀고 pad의 pull, 출력, bus keeper가 값을 정한다.
   */
  setInputValue(value: boolean | null) {
    this.externalValue = value;
    this.refreshInput();
  }

  /**
   * pad 레벨을 다시 해석하고 인터럽트, dormant 깨우기, PWM B 입력, PIO WAIT에 반영한다.
   */
  refreshInput() {
    this.padLevel = this.resolvePadLevel();
    const prevIrqStatus = this.irqStatus;
    const level = this.padLevel && this.inputEnable;
    // §2.19.3: 에지는 입력이 실제로 바뀔 때만 켠다. 같은 값을 다시 입력해도 켜지 않는다.
    // 레벨은 래치하지 않고 현재 입력을 따른다.
    if (level) {
      if (!this.irqInputLevel) {
        this.irqStatus |= IRQ_EDGE_HIGH;
      }
      this.irqStatus |= IRQ_LEVEL_HIGH;
      this.irqStatus &= ~IRQ_LEVEL_LOW;
    } else {
      if (this.irqInputLevel) {
        this.irqStatus |= IRQ_EDGE_LOW;
      }
      this.irqStatus |= IRQ_LEVEL_LOW;
      this.irqStatus &= ~IRQ_LEVEL_HIGH;
    }
    this.irqInputLevel = level;
    if (this.irqStatus !== prevIrqStatus) {
      this.rp2040.gpioIrqStatusChanged(this, this.irqStatus ^ prevIrqStatus);
    }
    // dormant 중에는 입력 변화가 칩을 깨울 수 있다(§2.11.3).
    if (this.rp2040.core.dormant) {
      this.rp2040.clocks.checkDormantWake();
    }
    if (this.functionSelect === FUNCTION_PWM) {
      this.rp2040.pwm.gpioOnInput(this.index);
    }
    for (const pio of this.rp2040.pio) {
      for (const machine of pio.machines) {
        if (
          machine.enabled &&
          machine.waiting &&
          machine.waitType === WaitType.Pin &&
          machine.waitIndex === this.index
        ) {
          machine.checkWait();
        }
      }
    }
  }

  checkForUpdates() {
    // 출력이 바뀌면 외부 구동이 없는 핀의 입력도 따라 바뀐다. 해석 값이 같으면 다시 반영하지 않는다.
    if (this.resolvePadLevel() !== this.padLevel) {
      this.refreshInput();
    }
    const { lastValue, value } = this;
    if (value !== lastValue) {
      this.lastValue = value;
      for (const listener of this.listeners) {
        listener(value, lastValue);
      }
    }
  }

  /**
   * 생성 중에 pad 값을 덮어쓴 뒤 호출한다. 다른 주변장치에 알리지 않고 pad 레벨과 레벨 인터럽트만 맞춘다.
   */
  settlePad() {
    this.padLevel = this.resolvePadLevel();
    const level = this.padLevel && this.inputEnable;
    this.irqInputLevel = level;
    this.irqStatus = level ? IRQ_LEVEL_HIGH : IRQ_LEVEL_LOW;
  }

  /**
   * IO_BANK0 CTRL·인터럽트 설정과 pad를 리셋값으로 돌린다.
   * - 외부 구동(setInputValue)은 그대로다.
   * - 에지 인터럽트는 남기지 않고 레벨 인터럽트만 현재 입력으로 맞춘다.
   * - 값이 바뀌면 리스너를 한 번 부른다. 함께 리셋되는 다른 주변장치에는 알리지 않는다.
   */
  reset(padValue: number) {
    this.ctrl = 0x1f;
    this.padValue = padValue;
    this.irqEnableMask = 0;
    this.irqForceMask = 0;
    this.settlePad();
    const { lastValue, value } = this;
    if (value !== lastValue) {
      this.lastValue = value;
      for (const listener of this.listeners) {
        listener(value, lastValue);
      }
    }
  }

  updateIRQValue(value: number) {
    if (value & IRQ_EDGE_LOW && this.irqStatus & IRQ_EDGE_LOW) {
      this.irqStatus &= ~IRQ_EDGE_LOW;
      this.rp2040.updateIOInterrupt();
    }
    if (value & IRQ_EDGE_HIGH && this.irqStatus & IRQ_EDGE_HIGH) {
      this.irqStatus &= ~IRQ_EDGE_HIGH;
      this.rp2040.updateIOInterrupt();
    }
  }

  addListener(callback: GPIOPinListener) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }
}
