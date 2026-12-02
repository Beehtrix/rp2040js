import { BasePeripheral, Peripheral } from './peripheral.js';

const RESET = 0x0; //Reset control.
const WDSEL = 0x4; //Watchdog select.
const RESET_DONE = 0x8; //Reset Done

export class RPReset extends BasePeripheral implements Peripheral {
  private resetReg: number = 0;
  private wdsel: number = 0;
  private reset_done: number = 0x1ffffff;

  /** 모델의 시작 상태(모든 블록이 리셋에서 풀림)로 돌린다. */
  reset() {
    this.resetReg = 0;
    this.wdsel = 0;
    this.reset_done = 0x1ffffff;
  }

  readUint32(offset: number) {
    switch (offset) {
      case RESET:
        return this.resetReg;
      case WDSEL:
        return this.wdsel;
      case RESET_DONE:
        return this.reset_done;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case RESET:
        this.resetReg = value & 0x1ffffff;
        break;
      case WDSEL:
        this.wdsel = value & 0x1ffffff;
        break;
      default:
        super.writeUint32(offset, value);
        break;
    }
  }
}
