import { BasePeripheral, Peripheral } from './peripheral.js';

const RESET = 0x0; //Reset control.
const WDSEL = 0x4; //Watchdog select.
const RESET_DONE = 0x8; //Reset Done

const ALL_BLOCKS = 0x1ffffff;

export class RPReset extends BasePeripheral implements Peripheral {
  // 표 203의 리셋값은 0x1ffffff(모든 블록이 리셋 상태)다. 모델은 bootrom이 블록을 푼 뒤 상태를
  // 모든 블록이 풀린 것(0)으로 근사한다(가정). bootrom이 풀어 둔 IO_QSPI·PADS_QSPI 등을 전제로
  // RESET_DONE만 기다리는 펌웨어를 bootrom 없이 실행할 수 있다.
  private resetReg: number = 0;
  private wdsel: number = 0;

  /** 모델의 시작 상태(모든 블록이 리셋에서 풀림)로 돌린다. */
  reset() {
    this.resetReg = 0;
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
        return ~this.resetReg & ALL_BLOCKS;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case RESET: {
        const next = value & ALL_BLOCKS;
        // 0에서 1로 바뀐 블록을 리셋한다. 이미 리셋 중인 블록은 다시 리셋하지 않는다.
        const entering = next & ~this.resetReg;
        this.resetReg = next;
        if (entering) {
          this.rp2040.resetBlocks(entering);
        }
        break;
      }
      case WDSEL:
        this.wdsel = value & ALL_BLOCKS;
        break;
      default:
        super.writeUint32(offset, value);
        break;
    }
  }
}
