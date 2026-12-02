import { BasePeripheral, Peripheral } from './peripheral.js';
import { RegisterTable } from './register-table.js';

// 레지스터 오프셋(데이터시트 §2.6.3.6 표 155)
const CTRL = 0x00;
const FLUSH = 0x04;
const STAT = 0x08;
const CTR_HIT = 0x0c;
const CTR_ACC = 0x10;
const STREAM_ADDR = 0x14;
const STREAM_CTR = 0x18;
const STREAM_FIFO = 0x1c;

// CTRL 필드(표 156)
const CTRL_EN = 1 << 0;
const CTRL_ERR_BADWRITE = 1 << 1;
const CTRL_POWER_DOWN = 1 << 3;
const CTRL_WRITE_BITS = CTRL_POWER_DOWN | CTRL_ERR_BADWRITE | CTRL_EN;
const CTRL_RESET = CTRL_ERR_BADWRITE | CTRL_EN;

// STAT 필드(표 158)
const STAT_FLUSH_READY = 1 << 0;
const STAT_FIFO_EMPTY = 1 << 1;

/**
 * XIP 캐시 컨트롤러 레지스터 블록(XIP_CTRL, `0x14000000`)이다.
 *
 * 캐시와 스트리밍 FIFO는 모델링하지 않는다. flash 읽기는 항상 `RP2040.flash`를 바로 읽는다.
 * - `CTRL`은 쓸 수 있는 필드를 저장한다. `ERR_BADWRITE`는 XIP 미러 쓰기의 버스 폴트 여부를 정한다.
 *   `EN`·`POWER_DOWN`은 저장만 한다.
 * - `FLUSH` 쓰기는 바로 끝난다. `STAT`은 flush 완료와 빈 FIFO를 읽는다.
 * - `CTR_HIT`은 캐시가 없어 0을 읽는다.
 * - `CTR_ACC`는 XIP 접근을 세지 않아 0을 읽는다. 하드웨어는 XIP 접근마다 올린다(표 160).
 * - 두 카운터 쓰기(WC)는 받기만 한다.
 * - `STREAM_ADDR`·`STREAM_CTR`는 쓴 값을 저장만 한다(표 161·162). 스트리밍 읽기는 일어나지 않아
 *   `STREAM_CTR`는 줄지 않고 `STREAM_FIFO`는 0을 읽는다(표 163은 RF이고 빈 FIFO의 값은 침묵한다. 가정).
 */
export class RPXIPCtrl extends BasePeripheral implements Peripheral {
  private ctrl = CTRL_RESET;
  private readonly registers = new RegisterTable([
    // 표 161: [31:2]
    { offset: STREAM_ADDR, writeMask: 0xfffffffc },
    // 표 162: [21:0]
    { offset: STREAM_CTR, writeMask: 0x003fffff },
    { offset: STREAM_FIFO, access: 'ro' },
  ]);

  /** CTRL과 스트리밍 레지스터를 리셋값으로 돌린다. */
  reset() {
    this.ctrl = CTRL_RESET;
    this.registers.reset();
  }

  /** XIP 미러(0x11000000~0x13ffffff) 쓰기를 버스 폴트로 낼지 여부(표 156 `ERR_BADWRITE`) */
  get errBadWrite() {
    return !!(this.ctrl & CTRL_ERR_BADWRITE);
  }

  readUint32(offset: number) {
    const tableValue = this.registers.read(offset);
    if (tableValue !== undefined) {
      return tableValue;
    }
    switch (offset) {
      case CTRL:
        return this.ctrl;
      case FLUSH:
        // SC 필드다. flush는 쓰는 즉시 끝나므로 0을 읽는다.
        return 0;
      case STAT:
        // 표 158 리셋 열은 FLUSH_READY 0이다. 같은 표와 §2.6.3.2는 XIP 블록 리셋 때 flush가 일어나고
        // 약 1024 사이클 걸린다고 쓴다. 이 모델은 flush를 바로 끝내므로 "진행 중이 아니면 1" 정의대로
        // 리셋 직후에도 1을 읽는다. 펌웨어의 FLUSH_READY 폴링이 멈추지 않는다.
        return STAT_FIFO_EMPTY | STAT_FLUSH_READY;
      case CTR_HIT:
      case CTR_ACC:
        return 0;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    if (this.registers.write(offset, value)) {
      return;
    }
    switch (offset) {
      case CTRL:
        this.ctrl = value & CTRL_WRITE_BITS;
        // 표 156: POWER_DOWN에 1을 쓰면 EN이 0이 된다.
        if (this.ctrl & CTRL_POWER_DOWN) {
          this.ctrl &= ~CTRL_EN;
        }
        break;
      case FLUSH:
      case CTR_HIT:
      case CTR_ACC:
        // flush는 바로 끝나고 카운터는 늘 0이라 쓰기로 바뀌는 상태가 없다.
        break;
      default:
        super.writeUint32(offset, value);
    }
  }
}
