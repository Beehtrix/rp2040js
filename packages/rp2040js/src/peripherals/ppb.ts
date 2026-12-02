import type { CortexM0Core } from '../cortex-m0-core.js';
import { RP2040 } from '../rp2040.js';
import { SysTick } from '../systick.js';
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

/** PPB stands for Private Periphral Bus.
 * These are peripherals that are part of the ARM Cortex Core, and there's one copy for each processor core.
 *
 * Included peripheral: NVIC, SysTick timer
 */
export class RPPPB extends BasePeripheral implements Peripheral {
  // SysTick 규칙은 SysTick 모듈에 있다. PPB는 레지스터 접근을 넘기고 clk_sys 주파수를 알린다.
  private readonly systick = new SysTick({
    clock: this.rp2040.clock,
    referenceFrequency: SYSTICK_REF_FREQUENCY,
    processorFrequency: this.rp2040.clocks.frequency('sys'),
    onException: () => this.core.nvic.pendSysTick(),
  });

  /** @param core 이 PPB가 속한 코어. NVIC·SCB·SysTick 예외는 이 코어에 간다. */
  constructor(
    rp2040: RP2040,
    name: string,
    readonly core: CortexM0Core,
  ) {
    super(rp2040, name);
    rp2040.clocks.onChange('sys', () => {
      this.systick.processorFrequency = rp2040.clocks.frequency('sys');
    });
    this.reset();
  }

  reset() {
    this.systick.reset();
  }

  readUint32(offset: number) {
    const { core } = this;

    switch (offset) {
      case CPUID:
        return 0x410cc601; /* Verified against actual hardware */

      case ICSR:
        return core.nvic.readIcsr(core.IPSR);

      case VTOR:
        return core.VTOR;

      case SCR:
        return core.SCR;

      /* NVIC */
      case NVIC_ISPR:
        return core.nvic.pending >>> 0;
      case NVIC_ICPR:
        return core.nvic.pending >>> 0;
      case NVIC_ISER:
        return core.nvic.enabled >>> 0;
      case NVIC_ICER:
        return core.nvic.enabled >>> 0;

      case NVIC_IPR0:
      case NVIC_IPR1:
      case NVIC_IPR2:
      case NVIC_IPR3:
      case NVIC_IPR4:
      case NVIC_IPR5:
      case NVIC_IPR6:
      case NVIC_IPR7:
        return core.nvic.readIpr((offset - NVIC_IPR0) >> 2);

      case SHPR2:
        return core.nvic.shpr2;
      case SHPR3:
        return core.nvic.shpr3;

      /* SysTick */
      case SYST_CSR:
        return this.systick.readCsr();
      case SYST_CVR:
        return this.systick.readCvr();
      case SYST_RVR:
        return this.systick.readRvr();
      case SYST_CALIB:
        return this.systick.readCalib();
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    const { core } = this;

    switch (offset) {
      case ICSR:
        core.nvic.writeIcsr(value);
        return;

      case VTOR:
        core.VTOR = value;
        return;

      case SCR:
        core.SCR = value;
        return;

      /* NVIC */
      case NVIC_ISPR:
        core.nvic.setPending(value);
        return;
      case NVIC_ICPR:
        core.nvic.clearPending(value);
        return;
      case NVIC_ISER:
        core.nvic.enable(value);
        return;
      case NVIC_ICER:
        core.nvic.disable(value);
        return;

      case NVIC_IPR0:
      case NVIC_IPR1:
      case NVIC_IPR2:
      case NVIC_IPR3:
      case NVIC_IPR4:
      case NVIC_IPR5:
      case NVIC_IPR6:
      case NVIC_IPR7:
        core.nvic.writeIpr((offset - NVIC_IPR0) >> 2, value);
        return;

      case SHPR2:
        core.nvic.shpr2 = value;
        return;
      case SHPR3:
        core.nvic.shpr3 = value;
        return;

      // SysTick
      case SYST_CSR:
        this.systick.writeCsr(value);
        return;
      case SYST_CVR:
        this.systick.writeCvr(value);
        return;
      case SYST_RVR:
        this.systick.writeRvr(value);
        return;

      default:
        super.writeUint32(offset, value);
    }
  }
}
