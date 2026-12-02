import { ALL_RESET_BLOCKS } from '../reset-sequence.js';
import { BasePeripheral, Peripheral } from './peripheral.js';

const RESET = 0x0; //Reset control.
const WDSEL = 0x4; //Watchdog select.
const RESET_DONE = 0x8; //Reset Done

export class RPReset extends BasePeripheral implements Peripheral {
  // 표 203: 리셋값은 0x1ffffff다. §2.14.1: 전원 인가 때 모든 블록이 리셋 상태다.
  // bootrom 없이 시작하면 RP2040.bootFromFlash()가 bootrom이 푸는 블록을 대신 푼다.
  private resetReg: number = ALL_RESET_BLOCKS;
  private wdsel: number = 0;

  /** 전원 인가 상태(모든 블록이 리셋 상태)로 돌린다. 블록 리셋은 하지 않는다. */
  reset() {
    this.resetReg = ALL_RESET_BLOCKS;
    this.wdsel = 0;
  }

  readUint32(offset: number) {
    switch (offset) {
      case RESET:
        return this.resetReg;
      case WDSEL:
        return this.wdsel;
      case RESET_DONE:
        // 표 205: 리셋에서 빠진 블록만 1이다. 모델은 리셋을 바로 끝낸다.
        return ~this.resetReg & ALL_RESET_BLOCKS;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case RESET: {
        const next = value & ALL_RESET_BLOCKS;
        // 0에서 1로 바뀐 블록을 리셋한다. 이미 리셋 중인 블록은 다시 리셋하지 않는다.
        const entering = next & ~this.resetReg;
        this.resetReg = next;
        if (entering) {
          this.rp2040.resetSequence.resetBlocks(entering);
        }
        break;
      }
      case WDSEL:
        this.wdsel = value & ALL_RESET_BLOCKS;
        break;
      default:
        super.writeUint32(offset, value);
        break;
    }
  }
}
