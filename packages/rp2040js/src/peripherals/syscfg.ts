import { BasePeripheral, Peripheral } from './peripheral.js';

const PROC0_NMI_MASK = 0;
// oxlint-disable-next-line eslint/no-unused-vars
const PROC1_NMI_MASK = 4;

export class RP2040SysCfg extends BasePeripheral implements Peripheral {
  /** PROC0_NMI_MASK를 리셋값 0으로 돌린다. 값은 코어가 가진다. */
  reset() {
    this.rp2040.core.interruptNMIMask = 0;
  }

  readUint32(offset: number) {
    switch (offset) {
      case PROC0_NMI_MASK:
        return this.rp2040.core.interruptNMIMask;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case PROC0_NMI_MASK:
        this.rp2040.core.interruptNMIMask = value;
        break;

      default:
        super.writeUint32(offset, value);
    }
  }
}
