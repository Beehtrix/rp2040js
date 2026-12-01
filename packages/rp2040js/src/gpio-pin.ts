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

function applyOverride(value: boolean, overrideType: number) {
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
  private rawInputValue = false;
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

  get inputValue() {
    return applyOverride(this.rawInputValue && this.inputEnable, this.inputOverride);
  }

  get irqValue() {
    return applyOverride(this.rawInterrupt, this.irqOverride);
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
    const inFromPad = this.rawInputValue ? 1 << 17 : 0;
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

  setInputValue(value: boolean) {
    this.rawInputValue = value;
    const prevIrqValue = this.irqValue;
    const level = value && this.inputEnable;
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
    if (this.irqValue !== prevIrqValue) {
      this.rp2040.updateIOInterrupt();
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
    const { lastValue, value } = this;
    if (value !== lastValue) {
      this.lastValue = value;
      for (const listener of this.listeners) {
        listener(value, lastValue);
      }
    }
  }

  refreshInput() {
    this.setInputValue(this.rawInputValue);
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
