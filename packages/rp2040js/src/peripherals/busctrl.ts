import { RP2040 } from '../rp2040.js';
import { BasePeripheral, Peripheral } from './peripheral.js';
import { RegisterTable } from './register-table.js';

/** Bus priority */
const BUS_PRIORITY = 0x000;

/** Bus priority acknowledge */
const BUS_PRIORITY_ACK = 0x004;

/** Bus fabric performance counter 0 */
const PERFCTR0 = 0x008;
/** Bus fabric performance event select for PERFCTR0 */
const PERFSEL0 = 0x00c;

/** Bus fabric performance counter 1 */
const PERFCTR1 = 0x010;
/** Bus fabric performance event select for PERFCTR1 */
const PERFSEL1 = 0x014;

/** Bus fabric performance counter 2 */
const PERFCTR2 = 0x018;
/** Bus fabric performance event select for PERFCTR2 */
const PERFSEL2 = 0x01c;

/** Bus fabric performance counter 3 */
const PERFCTR3 = 0x020;
/** Bus fabric performance event select for PERFCTR3 */
const PERFSEL3 = 0x024;

/**
 * 버스 패브릭 레지스터 블록이다. 중재는 모델링하지 않는다.
 *
 * - BUS_PRIORITY(표 6)는 DMA_W·DMA_R·PROC1·PROC0 비트를 저장만 한다.
 * - BUS_PRIORITY_ACK(표 7)는 리셋값 0이다. 중재 지연이 없으므로 BUS_PRIORITY를 쓰면 바로 1이 된다(가정).
 *   데이터시트는 "새 우선순위를 중재기가 받으면 1이 된다"고만 쓰고, 쓰기 전의 값은 리셋 열의 0이다.
 */
export class RPBUSCTRL extends BasePeripheral implements Peripheral {
  private priorityAcknowledged = false;
  private readonly registers = new RegisterTable([
    // DMA_W[12], DMA_R[8], PROC1[4], PROC0[0]
    { offset: BUS_PRIORITY, writeMask: 0x1111, set: () => (this.priorityAcknowledged = true) },
    { offset: BUS_PRIORITY_ACK, access: 'ro', get: () => (this.priorityAcknowledged ? 1 : 0) },
  ]);

  voltageSelect = 0;
  readonly perfCtr = [0, 0, 0, 0];
  readonly perfSel = [0x1f, 0x1f, 0x1f, 0x1f];

  constructor(rp2040: RP2040, name: string) {
    super(rp2040, name);
  }

  /** 성능 카운터와 선택 레지스터를 리셋값으로 돌린다. */
  reset() {
    this.registers.reset();
    this.priorityAcknowledged = false;
    this.voltageSelect = 0;
    this.perfCtr.fill(0);
    this.perfSel.fill(0x1f);
  }

  readUint32(offset: number) {
    const tableValue = this.registers.read(offset);
    if (tableValue !== undefined) {
      return tableValue;
    }
    switch (offset) {
      case PERFCTR0:
        return this.perfCtr[0];
      case PERFSEL0:
        return this.perfSel[0];
      case PERFCTR1:
        return this.perfCtr[1];
      case PERFSEL1:
        return this.perfSel[1];
      case PERFCTR2:
        return this.perfCtr[2];
      case PERFSEL2:
        return this.perfSel[2];
      case PERFCTR3:
        return this.perfCtr[3];
      case PERFSEL3:
        return this.perfSel[3];
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    if (this.registers.write(offset, value)) {
      return;
    }
    switch (offset) {
      case PERFCTR0:
        this.perfCtr[0] = 0;
        break;
      case PERFSEL0:
        this.perfSel[0] = value & 0x1f;
        break;
      case PERFCTR1:
        this.perfCtr[1] = 0;
        break;
      case PERFSEL1:
        this.perfSel[1] = value & 0x1f;
        break;
      case PERFCTR2:
        this.perfCtr[2] = 0;
        break;
      case PERFSEL2:
        this.perfSel[2] = value & 0x1f;
        break;
      case PERFCTR3:
        this.perfCtr[3] = 0;
        break;
      case PERFSEL3:
        this.perfSel[3] = value & 0x1f;
        break;
      default:
        super.writeUint32(offset, value);
    }
  }
}
