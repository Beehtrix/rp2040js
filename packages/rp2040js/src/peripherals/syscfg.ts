import { BasePeripheral, Peripheral } from './peripheral.js';

const PROC0_NMI_MASK = 0;
const PROC1_NMI_MASK = 4;

export class RP2040SysCfg extends BasePeripheral implements Peripheral {
  /** PROC0_NMI_MASK·PROC1_NMI_MASK를 리셋값 0으로 돌린다. 값은 각 코어가 가진다. */
  reset() {
    for (const core of this.rp2040.cores) {
      core.nvic.nmiMask = 0;
    }
  }

  readUint32(offset: number) {
    switch (offset) {
      case PROC0_NMI_MASK:
        return this.rp2040.cores[0].nvic.nmiMask;
      case PROC1_NMI_MASK:
        return this.rp2040.cores[1].nvic.nmiMask;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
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
