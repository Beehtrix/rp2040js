import { BasePeripheral, Peripheral } from './peripheral.js';
import { RegisterTable } from './register-table.js';

const PROC0_NMI_MASK = 0;
const PROC1_NMI_MASK = 4;
const PROC_CONFIG = 0x08;
const PROC_IN_SYNC_BYPASS = 0x0c;
const PROC_IN_SYNC_BYPASS_HI = 0x10;
const DBGFORCE = 0x14;
const MEMPOWERDOWN = 0x18;

// PROC_CONFIG(표 364): PROCn_HALTED는 코어가 디버거에 멈춘 상태를 나타낸다.
const PROC_CONFIG_PROC0_HALTED = 1 << 0;
const PROC_CONFIG_PROC1_HALTED = 1 << 1;

/**
 * SYSCFG 레지스터 블록이다.
 *
 * NMI 마스크는 각 코어(NVIC)가 값을 가진다. 나머지는 표가 저장만 하고 동작에는 쓰이지 않는다.
 * DAP 인스턴스 ID, 입력 동기기 우회, SWD 직접 제어(DBGFORCE), 메모리 전원 차단(MEMPOWERDOWN)은 모델에 대응하는 하드웨어가 없다.
 * PROCn_HALTED는 디버거가 코어를 멈췄는지(`DebugPort.isHalted`)를 따른다. DBGFORCE의 SWDO(RO, undef)는 0으로 읽는다(가정).
 */
export class RP2040SysCfg extends BasePeripheral implements Peripheral {
  private readonly registers = new RegisterTable([
    // PROC1_DAP_INSTID[31:28]=0x1, PROC0_DAP_INSTID[27:24]=0x0
    {
      offset: PROC_CONFIG,
      reset: 0x10000000,
      writeMask: 0xff000000,
      liveBits: () =>
        (this.rp2040.debug.isHalted(this.rp2040.cores[0]) ? PROC_CONFIG_PROC0_HALTED : 0) |
        (this.rp2040.debug.isHalted(this.rp2040.cores[1]) ? PROC_CONFIG_PROC1_HALTED : 0),
    },
    // 표 365: GPIO 0~29
    { offset: PROC_IN_SYNC_BYPASS, writeMask: 0x3fffffff },
    // 표 366: GPIO 30~35(QSPI)
    { offset: PROC_IN_SYNC_BYPASS_HI, writeMask: 0x3f },
    // 표 367: PROCn_SWCLK·SWDI 리셋 1, ATTACH 리셋 0. SWDO는 RO
    { offset: DBGFORCE, reset: 0x66, writeMask: 0xee },
    // 표 368: ROM, USB, SRAM5~0
    { offset: MEMPOWERDOWN, writeMask: 0xff },
  ]);

  /** NMI 마스크와 표 레지스터를 리셋값으로 돌린다. NMI 마스크 값은 각 코어가 가진다. */
  reset() {
    this.registers.reset();
    for (const core of this.rp2040.cores) {
      core.nvic.nmiMask = 0;
    }
  }

  readUint32(offset: number) {
    const tableValue = this.registers.read(offset);
    if (tableValue !== undefined) {
      return tableValue;
    }
    switch (offset) {
      case PROC0_NMI_MASK:
        return this.rp2040.cores[0].nvic.nmiMask;
      case PROC1_NMI_MASK:
        return this.rp2040.cores[1].nvic.nmiMask;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    if (this.registers.write(offset, value)) {
      return;
    }
    switch (offset) {
      case PROC0_NMI_MASK:
        this.rp2040.cores[0].nvic.nmiMask = value;
        break;
      case PROC1_NMI_MASK:
        this.rp2040.cores[1].nvic.nmiMask = value;
        break;

      default:
        super.writeUint32(offset, value);
    }
  }
}
