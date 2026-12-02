import type { CortexM0Core } from '../cortex-m0-core.js';
import { RP2040 } from '../rp2040.js';
import { Timer32, Timer32PeriodicAlarm, TimerMode } from '../utils/timer32.js';
import { BasePeripheral, Peripheral } from './peripheral.js';

export const CPUID = 0xd00;
export const ICSR = 0xd04;
export const VTOR = 0xd08;
const SCR = 0xd10;
export const SHPR2 = 0xd1c;
export const SHPR3 = 0xd20;

const SYST_CSR = 0x010; // SysTick Control and Status Register
const SYST_RVR = 0x014; // SysTick Reload Value Register
const SYST_CVR = 0x018; // SysTick Current Value Register
const SYST_CALIB = 0x01c; // SysTick Calibration Value Register
// 데이터시트 §4.6.1.1: CLKSOURCE=0이면 SysTick은 watchdog의 microsecond tick(§4.7.2)을 센다.
// tick은 공칭 1 µs다. watchdog TICK.CYCLES 분주는 아직 흉내 내지 않는다.
const SYSTICK_REF_FREQUENCY = 1_000_000;
const NVIC_ISER = 0x100; // Interrupt Set-Enable Register
const NVIC_ICER = 0x180; // Interrupt Clear-Enable Register
const NVIC_ISPR = 0x200; // Interrupt Set-Pending Register
const NVIC_ICPR = 0x280; // Interrupt Clear-Pending Register

// Interrupt priority registers:
const NVIC_IPR0 = 0x400;
const NVIC_IPR1 = 0x404;
const NVIC_IPR2 = 0x408;
const NVIC_IPR3 = 0x40c;
const NVIC_IPR4 = 0x410;
const NVIC_IPR5 = 0x414;
const NVIC_IPR6 = 0x418;
const NVIC_IPR7 = 0x41c;

/** ICSR Bits */
const NMIPENDSET = 1 << 31;
const PENDSVSET = 1 << 28;
const PENDSVCLR = 1 << 27;
const PENDSTSET = 1 << 26;
const PENDSTCLR = 1 << 25;
const ISRPREEMPT = 1 << 23;
const ISRPENDING = 1 << 22;
const VECTPENDING_MASK = 0x1ff;
const VECTPENDING_SHIFT = 12;
const VECTACTIVE_MASK = 0x1ff;
const VECTACTIVE_SHIFT = 0;

/** PPB stands for Private Periphral Bus.
 * These are peripherals that are part of the ARM Cortex Core, and there's one copy for each processor core.
 *
 * Included peripheral: NVIC, SysTick timer
 */
export class RPPPB extends BasePeripheral implements Peripheral {
  // Systick
  systickCountFlag = false;
  systickClkSource = false;
  systickIntEnable = false;
  systickReload = 0;
  readonly systickTimer = new Timer32(this.rp2040.clock, this.rp2040.clocks.frequency('sys'));
  readonly systickAlarm = new Timer32PeriodicAlarm(this.systickTimer, () => {
    this.systickCountFlag = true;
    if (this.systickIntEnable) {
      const { core } = this;
      const newlyPending = !core.pendingSystick;
      core.pendingSystick = true;
      core.exceptionStateChanged(newlyPending);
    }
    this.systickTimer.set(this.systickReload);
  });

  /** @param core 이 PPB가 속한 코어. NVIC·SCB·SysTick 예외는 이 코어에 간다. */
  constructor(
    rp2040: RP2040,
    name: string,
    readonly core: CortexM0Core,
  ) {
    super(rp2040, name);
    rp2040.clocks.onChange('sys', () => this.updateSystickFrequency());
    this.systickTimer.top = 0xffffff;
    this.systickTimer.mode = TimerMode.Decrement;
    this.systickAlarm.target = 0;
    this.systickAlarm.enable = true;
    this.reset();
  }

  reset() {
    // COUNTFLAG도 SYST_CSR 필드라 리셋값 0으로 돌린다(표 89). 쓰기로는 지워지지 않는다.
    this.systickCountFlag = false;
    this.writeUint32(SYST_CSR, 0);
    this.writeUint32(SYST_RVR, 0xffffff);
    this.systickTimer.set(0xffffff);
  }

  /** CLKSOURCE에 맞춰 SysTick 카운터의 클록을 고른다. 1이면 clk_sys, 0이면 1 µs tick이다. */
  private updateSystickFrequency() {
    const hz = this.systickClkSource ? this.rp2040.clocks.frequency('sys') : SYSTICK_REF_FREQUENCY;
    if (this.systickTimer.frequency !== hz) {
      this.systickTimer.frequency = hz;
    }
  }

  readUint32(offset: number) {
    const { core } = this;

    switch (offset) {
      case CPUID:
        return 0x410cc601; /* Verified against actual hardware */

      case ICSR: {
        // ISRPENDING은 enable된 외부 IRQ의 pending만 센다(가정: VECTPENDING과 같이 enable을 반영한다).
        const isrPending = (core.pendingInterrupts & core.enabledInterrupts) !== 0;
        const vectPending = core.vectPending;
        return (
          (core.pendingNMI ? NMIPENDSET : 0) |
          (core.pendingPendSV ? PENDSVSET : 0) |
          (core.pendingSystick ? PENDSTSET : 0) |
          (isrPending ? ISRPENDING : 0) |
          (vectPending << VECTPENDING_SHIFT) |
          ((core.IPSR & VECTACTIVE_MASK) << VECTACTIVE_SHIFT)
        );
      }

      case VTOR:
        return core.VTOR;

      case SCR:
        return core.SCR;

      /* NVIC */
      case NVIC_ISPR:
        return core.pendingInterrupts >>> 0;
      case NVIC_ICPR:
        return core.pendingInterrupts >>> 0;
      case NVIC_ISER:
        return core.enabledInterrupts >>> 0;
      case NVIC_ICER:
        return core.enabledInterrupts >>> 0;

      case NVIC_IPR0:
      case NVIC_IPR1:
      case NVIC_IPR2:
      case NVIC_IPR3:
      case NVIC_IPR4:
      case NVIC_IPR5:
      case NVIC_IPR6:
      case NVIC_IPR7: {
        const regIndex = (offset - NVIC_IPR0) >> 2;
        let result = 0;
        for (let byteIndex = 0; byteIndex < 4; byteIndex++) {
          const interruptNumber = regIndex * 4 + byteIndex;
          for (let priority = 0; priority < core.interruptPriorities.length; priority++) {
            if (core.interruptPriorities[priority] & (1 << interruptNumber)) {
              result |= priority << (8 * byteIndex + 6);
            }
          }
        }
        return result;
      }

      case SHPR2:
        return core.SHPR2;
      case SHPR3:
        return core.SHPR3;

      /* SysTick */
      case SYST_CSR: {
        const countFlagValue = this.systickCountFlag ? 1 << 16 : 0;
        const clkSourceValue = this.systickClkSource ? 1 << 2 : 0;
        const tickIntValue = this.systickIntEnable ? 1 << 1 : 0;
        const enableFlagValue = this.systickTimer.enable ? 1 << 0 : 0;
        this.systickCountFlag = false;
        return countFlagValue | clkSourceValue | tickIntValue | enableFlagValue;
      }
      case SYST_CVR:
        return this.systickTimer.counter;
      case SYST_RVR:
        return this.systickReload;
      case SYST_CALIB:
        return 0x0000270f;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    const { core } = this;

    switch (offset) {
      case ICSR: {
        // 새로 pending이 된 예외가 있는지 모아 대기 해제·SEVONPEND 판단에 넘긴다
        let newlyPending = false;
        if (value & NMIPENDSET) {
          newlyPending ||= !core.pendingNMI;
          core.pendingNMI = true;
        }
        if (value & PENDSVSET) {
          newlyPending ||= !core.pendingPendSV;
          core.pendingPendSV = true;
        }
        if (value & PENDSVCLR) {
          core.pendingPendSV = false;
        }
        if (value & PENDSTSET) {
          newlyPending ||= !core.pendingSystick;
          core.pendingSystick = true;
        }
        if (value & PENDSTCLR) {
          core.pendingSystick = false;
        }
        if (value & (NMIPENDSET | PENDSVSET | PENDSTSET)) {
          core.exceptionStateChanged(newlyPending);
        }
        return;
      }

      case VTOR:
        core.VTOR = value;
        return;

      case SCR:
        core.SCR = value;
        return;

      /* NVIC */
      case NVIC_ISPR: {
        const newlyPending = (value & ~core.pendingInterrupts) !== 0;
        core.pendingInterrupts |= value;
        core.exceptionStateChanged(newlyPending);
        return;
      }
      case NVIC_ICPR:
        core.clearPendingInterrupts(value);
        return;
      case NVIC_ISER:
        core.enabledInterrupts |= value;
        core.exceptionStateChanged();
        return;
      case NVIC_ICER:
        core.enabledInterrupts &= ~value;
        return;

      case NVIC_IPR0:
      case NVIC_IPR1:
      case NVIC_IPR2:
      case NVIC_IPR3:
      case NVIC_IPR4:
      case NVIC_IPR5:
      case NVIC_IPR6:
      case NVIC_IPR7: {
        const regIndex = (offset - NVIC_IPR0) >> 2;
        for (let byteIndex = 0; byteIndex < 4; byteIndex++) {
          const interruptNumber = regIndex * 4 + byteIndex;
          const newPriority = (value >> (8 * byteIndex + 6)) & 0x3;
          for (let priority = 0; priority < core.interruptPriorities.length; priority++) {
            core.interruptPriorities[priority] &= ~(1 << interruptNumber);
          }
          core.interruptPriorities[newPriority] |= 1 << interruptNumber;
        }
        core.exceptionStateChanged();
        return;
      }

      case SHPR2:
        core.SHPR2 = value;
        core.exceptionStateChanged();
        return;
      case SHPR3:
        core.SHPR3 = value;
        core.exceptionStateChanged();
        return;

      // SysTick
      case SYST_CSR:
        this.systickClkSource = value & (1 << 2) ? true : false;
        this.updateSystickFrequency();
        this.systickIntEnable = value & (1 << 1) ? true : false;
        this.systickTimer.enable = value & (1 << 0) ? true : false;
        return;
      case SYST_CVR:
        this.systickTimer.set(0);
        return;
      case SYST_RVR:
        this.systickReload = value;
        return;

      default:
        super.writeUint32(offset, value);
    }
  }
}
