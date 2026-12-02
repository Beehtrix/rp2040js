import { BasePeripheral, Peripheral } from './peripheral.js';

const FRCE_ON = 0x00;
const FRCE_OFF = 0x04;
const WDSEL = 0x08;
const DONE = 0x0c;

const PSM_BITS_MASK = 0x0001ffff;
// FRCE_OFF·DONE의 core1 비트(표 199, 표 201)
const PROC1 = 1 << 16;

export class RPPSM extends BasePeripheral implements Peripheral {
  private frceOn = 0;
  private frceOff = 0;
  private wdsel = 0;

  /** `FRCE_OFF.PROC1`이 1이면 core1은 리셋 상태로 잡혀 있다. */
  get core1Held() {
    return (this.frceOff & PROC1) !== 0;
  }

  /** FRCE_ON·FRCE_OFF·WDSEL을 리셋값 0으로 돌린다. */
  reset() {
    this.frceOn = 0;
    this.frceOff = 0;
    this.wdsel = 0;
  }

  readUint32(offset: number) {
    switch (offset) {
      case FRCE_ON:
        return this.frceOn;
      case FRCE_OFF:
        return this.frceOff;
      case WDSEL:
        return this.wdsel;
      case DONE:
        // Domains are ready unless forced off (FRCE_ON overrides FRCE_OFF)
        return (PSM_BITS_MASK & ~this.frceOff) | (this.frceOn & this.frceOff);
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case FRCE_ON:
        this.frceOn = value & PSM_BITS_MASK;
        break;
      case FRCE_OFF: {
        const wasHeld = this.core1Held;
        this.frceOff = value & PSM_BITS_MASK;
        // core1 리셋을 풀면 bootrom 리셋 벡터부터 다시 시작한다(pico-sdk multicore_reset_core1)
        if (wasHeld && !this.core1Held) {
          this.rp2040.cores[1].reset();
        }
        break;
      }
      case WDSEL:
        this.wdsel = value & PSM_BITS_MASK;
        break;
      default:
        super.writeUint32(offset, value);
        break;
    }
  }
}
