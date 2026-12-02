import { resolvePadLevel } from '../gpio-pad.js';
import { applyOverride } from '../gpio-pin.js';
import { BasePeripheral, Peripheral } from './peripheral.js';

// 레지스터 배치(표 327): 핀마다 STATUS(+0)·CTRL(+4) 8바이트, 핀 순서는 SCLK, SS, SD0~SD3이다.
const PIN_COUNT = 6;
const SS_PIN = 1;
const PIN_REGISTERS_END = PIN_COUNT * 8;
// INTR~DORMANT_WAKE_INTS(0x030~0x054)는 구현하지 않는다. 읽으면 0이고 쓰기는 버린다.
const INTERRUPT_REGISTERS_START = 0x30;
const INTERRUPT_REGISTERS_END = 0x54;

// CTRL의 FUNCSEL[4:0], OUTOVER[9:8], OEOVER[13:12], INOVER[17:16], IRQOVER[29:28]만 쓸 수 있다(표 329·331).
const CTRL_WRITE_MASK = 0x3003_331f;
const CTRL_RESET = 0x1f;

const FUNCSEL_XIP_SS_N = 0;
const FUNCSEL_MASK = 0x1f;

const STATUS_OUTFROMPERI = 1 << 8;
const STATUS_OUTTOPAD = 1 << 9;
const STATUS_OEFROMPERI = 1 << 12;
const STATUS_OETOPAD = 1 << 13;
const STATUS_INFROMPAD = 1 << 17;
const STATUS_INTOPERI = 1 << 19;

/**
 * IO_QSPI. QSPI 핀의 FUNCSEL과 OUTOVER·OEOVER·INOVER를 저장한다.
 * 동작으로 이어지는 것은 QSPI_SS_N뿐이다. SSI가 `xip_ss_n` 기능(FUNCSEL 0)으로 구동하는 CS 레벨을
 * 계산해 flash 모델에 알린다(§4.10.2.1). SS 외의 핀은 레지스터 값만 저장한다.
 */
export class RPIOQSPI extends BasePeripheral implements Peripheral {
  private readonly ctrl = new Uint32Array(PIN_COUNT).fill(CTRL_RESET);
  // 구동하는 쪽이 없고 pull도 없을 때 유지하는 직전 SS 레벨
  private lastSsLevel = true;

  /** 핀 CTRL을 리셋값(FUNCSEL NULL)으로 돌린다(표 329·331·333~336). */
  reset() {
    this.ctrl.fill(CTRL_RESET);
    this.lastSsLevel = true;
  }

  /** SS pad의 레벨이다. true가 high(CS 비활성)다. */
  get ssPadHigh() {
    const ctrl = this.ctrl[SS_PIN];
    const { outToPad, oeToPad } = this.ssOutputs(ctrl);
    return this.resolveSsLevel(outToPad, oeToPad);
  }

  private ssOutputs(ctrl: number) {
    const fromSsi = (ctrl & FUNCSEL_MASK) === FUNCSEL_XIP_SS_N;
    // FUNCSEL이 0일 때만 SSI가 SS를 구동한다. 그 밖(NULL 포함)에는 구동하는 쪽이 없다.
    // SIO 기능(FUNCSEL 5)은 모델링하지 않는다.
    const outFromPeri = fromSsi ? !this.rp2040.ssi.chipSelectAsserted : false;
    const oeFromPeri = fromSsi;
    return {
      outFromPeri,
      oeFromPeri,
      outToPad: applyOverride(outFromPeri, (ctrl >> 8) & 0x3),
      oeToPad: applyOverride(oeFromPeri, (ctrl >> 12) & 0x3),
    };
  }

  private resolveSsLevel(outToPad: boolean, oeToPad: boolean) {
    const pad = this.rp2040.qspi[SS_PIN];
    // SS pad는 외부 구동을 모델링하지 않는다. 리셋 때 pull-up이라 구동하는 쪽이 없으면 high다.
    const level = resolvePadLevel({
      external: null,
      outputEnable: oeToPad,
      outputDisable: pad.outputDisable,
      outputValue: outToPad,
      pullUp: pad.pullupEnabled,
      pullDown: pad.pulldownEnabled,
      previous: this.lastSsLevel,
    });
    this.lastSsLevel = level;
    return level;
  }

  private status(pin: number) {
    if (pin !== SS_PIN) {
      return 0;
    }
    const ctrl = this.ctrl[pin];
    const { outFromPeri, oeFromPeri, outToPad, oeToPad } = this.ssOutputs(ctrl);
    const level = this.resolveSsLevel(outToPad, oeToPad);
    const inToPeri = applyOverride(level, (ctrl >> 16) & 0x3);
    return (
      (outFromPeri ? STATUS_OUTFROMPERI : 0) |
      (outToPad ? STATUS_OUTTOPAD : 0) |
      (oeFromPeri ? STATUS_OEFROMPERI : 0) |
      (oeToPad ? STATUS_OETOPAD : 0) |
      (level ? STATUS_INFROMPAD : 0) |
      (inToPeri ? STATUS_INTOPERI : 0)
    );
  }

  readUint32(offset: number) {
    if (offset < PIN_REGISTERS_END) {
      const pin = offset >>> 3;
      return offset & 0x4 ? this.ctrl[pin] : this.status(pin);
    }
    if (offset >= INTERRUPT_REGISTERS_START && offset <= INTERRUPT_REGISTERS_END) {
      return 0;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    if (offset < PIN_REGISTERS_END) {
      if (offset & 0x4) {
        this.ctrl[offset >>> 3] = value & CTRL_WRITE_MASK;
        // CS 레벨이 바뀌면 flash가 명령을 시작하거나 확정한다.
        this.rp2040.ssi.updateChipSelect();
      }
      // STATUS는 읽기 전용이다.
      return;
    }
    if (offset >= INTERRUPT_REGISTERS_START && offset <= INTERRUPT_REGISTERS_END) {
      return;
    }
    super.writeUint32(offset, value);
  }
}
