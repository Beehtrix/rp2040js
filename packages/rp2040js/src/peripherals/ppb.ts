import type { CortexM0Core } from '../cortex-m0-core.js';
import { RP2040 } from '../rp2040.js';
import { SysTick } from '../systick.js';
import { BasePeripheral, Peripheral } from './peripheral.js';
import { RegisterTable } from './register-table.js';

export const CPUID = 0xd00;
export const ICSR = 0xd04;
export const VTOR = 0xd08;
const AIRCR = 0xd0c;
const SCR = 0xd10;
const CCR = 0xd14;
export const SHPR2 = 0xd1c;
export const SHPR3 = 0xd20;
const SHCSR = 0xd24;
const MPU_TYPE = 0xd90;
const MPU_CTRL = 0xd94;
const MPU_RNR = 0xd98;
const MPU_RBAR = 0xd9c;
const MPU_RASR = 0xda0;

// AIRCR(표 108)
const AIRCR_VECTKEY = 0x05fa;
// 읽으면 VECTKEYSTAT 0xFA05가 나온다. 근거는 ARMv6-M ARM B3.2.6이고 데이터시트는 "Reads as Unknown"으로 침묵한다.
const AIRCR_READ_VALUE = 0xfa050000;
const AIRCR_SYSRESETREQ = 1 << 2;
const AIRCR_VECTCLRACTIVE = 1 << 1;

// 표 110: 본문은 STKALIGN(비트 9)·UNALIGN_TRP(비트 3)가 "항상 1"이다. Reset 열의 0x0과 어긋나 본문을 따른다.
const CCR_VALUE = (1 << 9) | (1 << 3);
// 표 114: DREGION[15:8]=8, 나머지는 0이다.
const MPU_TYPE_VALUE = 8 << 8;
const MPU_REGIONS = 8;
// 표 117: VALID(비트 4)는 쓰기에서만 뜻이 있고 항상 0으로 읽힌다. REGION(3:0)은 읽으면 MPU_RNR이다.
const MPU_RBAR_ADDR = 0xffffff00;
const MPU_RBAR_VALID = 1 << 4;
const MPU_REGION_MASK = 0xf;
// 표 118: 비트 7:6은 예약이다.
const MPU_RASR_MASK = 0xffffff3f;

const SYST_CSR = 0x010; // SysTick Control and Status Register
const SYST_RVR = 0x014; // SysTick Reload Value Register
const SYST_CVR = 0x018; // SysTick Current Value Register
const SYST_CALIB = 0x01c; // SysTick Calibration Value Register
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
    // 데이터시트 §4.6.1.1: CLKSOURCE=0이면 SysTick은 watchdog의 박자(§4.7.2)를 센다.
    reference: this.rp2040.tickGenerator,
    processorFrequency: this.rp2040.clocks.frequency('sys'),
    onException: () => this.core.nvic.pendSysTick(),
  });

  // 값을 코어·NVIC가 가진 VTOR·SHPR·SHCSR도 쓰기 마스크와 접근 종류는 여기서 선언한다.
  private readonly registers = new RegisterTable([
    // 표 107: TBLOFF[31:8]
    {
      offset: VTOR,
      writeMask: 0xffffff00,
      get: () => this.core.VTOR,
      set: (value) => (this.core.VTOR = value),
    },
    // 표 111: PRI_11[31:30]
    {
      offset: SHPR2,
      writeMask: 0xc0000000,
      get: () => this.core.nvic.shpr2,
      set: (value) => (this.core.nvic.shpr2 = value),
    },
    // 표 112: PRI_15[31:30], PRI_14[23:22]
    {
      offset: SHPR3,
      writeMask: 0xc0c00000,
      get: () => this.core.nvic.shpr3,
      set: (value) => (this.core.nvic.shpr3 = value),
    },
    { offset: CCR, access: 'ro', reset: CCR_VALUE },
    // 표 113: SVCALLPENDED[15]
    {
      offset: SHCSR,
      writeMask: 0x8000,
      get: () => this.core.nvic.readShcsr(),
      set: (value) => this.core.nvic.writeShcsr(value),
    },
    { offset: MPU_TYPE, access: 'ro', reset: MPU_TYPE_VALUE },
    // 표 115: PRIVDEFENA[2], HFNMIENA[1], ENABLE[0]. MPU 검사는 하지 않고 저장만 한다.
    { offset: MPU_CTRL, writeMask: 0x7 },
    // 표 116: REGION[3:0]
    { offset: MPU_RNR, writeMask: MPU_REGION_MASK },
  ]);

  // MPU 영역 8개의 MPU_RBAR·MPU_RASR 저장값. 주소 검사는 하지 않는다(docs/design/19-register-table.md 한계).
  private readonly mpuBase = new Uint32Array(MPU_REGIONS);
  private readonly mpuAttributes = new Uint32Array(MPU_REGIONS);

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
    this.registers.reset();
    this.mpuBase.fill(0);
    this.mpuAttributes.fill(0);
  }

  /** MPU_RNR이 고른 영역 번호. 표는 4비트를 저장하지만 영역은 8개라 하위 3비트로 고른다(가정). */
  private get mpuRegion() {
    return this.registers.read(MPU_RNR)! & (MPU_REGIONS - 1);
  }

  /** AIRCR 쓰기(표 108). VECTKEY가 0x05FA일 때만 반영한다. */
  private writeAircr(value: number) {
    if (value >>> 16 !== AIRCR_VECTKEY) {
      return;
    }
    // VECTCLRACTIVE는 DAP가 코어를 멈춘 동안에만 켤 수 있다. 멈추지 않은 코어에서는 무시한다.
    if (value & AIRCR_VECTCLRACTIVE && this.rp2040.debug.isHalted(this.core)) {
      this.core.clearActiveExceptions();
    }
    // §2.4.2.9: NVIC는 코어만 리셋하고 칩의 주변장치는 리셋하지 않는다.
    if (value & AIRCR_SYSRESETREQ) {
      this.core.reset();
    }
  }

  private writeMpuBase(value: number) {
    if (value & MPU_RBAR_VALID) {
      this.registers.write(MPU_RNR, value & MPU_REGION_MASK);
    }
    this.mpuBase[this.mpuRegion] = (value & MPU_RBAR_ADDR) >>> 0;
  }

  readUint32(offset: number) {
    const { core } = this;

    const tableValue = this.registers.read(offset);
    if (tableValue !== undefined) {
      return tableValue;
    }

    switch (offset) {
      case AIRCR:
        return AIRCR_READ_VALUE;

      case MPU_RBAR:
        return (
          (this.mpuBase[this.mpuRegion] | (this.registers.read(MPU_RNR)! & MPU_REGION_MASK)) >>> 0
        );

      case MPU_RASR:
        return this.mpuAttributes[this.mpuRegion];

      case CPUID:
        return 0x410cc601; /* Verified against actual hardware */

      case ICSR:
        return core.nvic.readIcsr(core.IPSR);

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

    if (this.registers.write(offset, value)) {
      return;
    }

    switch (offset) {
      case ICSR:
        core.nvic.writeIcsr(value);
        return;

      case AIRCR:
        this.writeAircr(value);
        return;

      case MPU_RBAR:
        this.writeMpuBase(value);
        return;

      case MPU_RASR:
        this.mpuAttributes[this.mpuRegion] = (value & MPU_RASR_MASK) >>> 0;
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
