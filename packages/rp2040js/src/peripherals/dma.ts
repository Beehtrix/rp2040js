import { IRQ } from '../irq.js';
import { RP2040 } from '../rp2040.js';
import { bitReverse } from '../utils/bit.js';
import { atomicUpdate, BasePeripheral, Peripheral } from './peripheral.js';

export enum DREQChannel {
  DREQ_PIO0_TX0,
  DREQ_PIO0_TX1,
  DREQ_PIO0_TX2,
  DREQ_PIO0_TX3,
  DREQ_PIO0_RX0,
  DREQ_PIO0_RX1,
  DREQ_PIO0_RX2,
  DREQ_PIO0_RX3,
  DREQ_PIO1_TX0,
  DREQ_PIO1_TX1,
  DREQ_PIO1_TX2,
  DREQ_PIO1_TX3,
  DREQ_PIO1_RX0,
  DREQ_PIO1_RX1,
  DREQ_PIO1_RX2,
  DREQ_PIO1_RX3,
  DREQ_SPI0_TX,
  DREQ_SPI0_RX,
  DREQ_SPI1_TX,
  DREQ_SPI1_RX,
  DREQ_UART0_TX,
  DREQ_UART0_RX,
  DREQ_UART1_TX,
  DREQ_UART1_RX,
  DREQ_PWM_WRAP0,
  DREQ_PWM_WRAP1,
  DREQ_PWM_WRAP2,
  DREQ_PWM_WRAP3,
  DREQ_PWM_WRAP4,
  DREQ_PWM_WRAP5,
  DREQ_PWM_WRAP6,
  DREQ_PWM_WRAP7,
  DREQ_I2C0_TX,
  DREQ_I2C0_RX,
  DREQ_I2C1_TX,
  DREQ_I2C1_RX,
  DREQ_ADC,
  DREQ_XIP_STREAM,
  DREQ_XIP_SSITX,
  DREQ_XIP_SSIRX,
  DREQ_MAX,
}

enum TREQ {
  Timer0 = 0x3b,
  Timer1 = 0x3c,
  Timer2 = 0x3d,
  Timer3 = 0x3e,
  Permanent = 0x3f,
}

// Per-channel registers
const CHn_READ_ADDR = 0x000; // DMA Channel n Read Address pointer
const CHn_WRITE_ADDR = 0x004; // DMA Channel n Write Address pointer
const CHn_TRANS_COUNT = 0x008; // DMA Channel n Transfer Count
const CHn_CTRL_TRIG = 0x00c; // DMA Channel n Control and Status
const CHn_AL1_CTRL = 0x010; // Alias for channel n CTRL register
const CHn_AL1_READ_ADDR = 0x014; // Alias for channel n READ_ADDR register
const CHn_AL1_WRITE_ADDR = 0x018; // Alias for channel n WRITE_ADDR register
const CHn_AL1_TRANS_COUNT_TRIG = 0x01c; // Alias for channel n TRANS_COUNT register
const CHn_AL2_CTRL = 0x020; // Alias for channel n CTRL register
const CHn_AL2_TRANS_COUNT = 0x024; // Alias for channel n TRANS_COUNT register
const CHn_AL2_READ_ADDR = 0x028; // Alias for channel n READ_ADDR register
const CHn_AL2_WRITE_ADDR_TRIG = 0x02c; // Alias for channel n WRITE_ADDR register
const CHn_AL3_CTRL = 0x030; // Alias for channel n CTRL register
const CHn_AL3_WRITE_ADDR = 0x034; // Alias for channel n WRITE_ADDR register
const CHn_AL3_TRANS_COUNT = 0x038; // Alias for channel n TRANS_COUNT register
const CHn_AL3_READ_ADDR_TRIG = 0x03c; // Alias for channel n READ_ADDR register
const CHn_DBG_CTDREQ = 0x800;
const CHn_DBG_TCR = 0x804;
const CHANNEL_REGISTERS_SIZE = 12 * 0x40;
const CHANNEL_REGISTERS_MASK = 0x83f;

// General DMA registers
const INTR = 0x400; // Interrupt Status (raw)
const INTE0 = 0x404; // Interrupt Enables for IRQ 0
const INTF0 = 0x408; // Force Interrupts
const INTS0 = 0x40c; // Interrupt Status for IRQ 0
const INTE1 = 0x414; // Interrupt Enables for IRQ 1
const INTF1 = 0x418; // Force Interrupts for IRQ 1
const INTS1 = 0x41c; // Interrupt Status (masked) for IRQ 1
const TIMER0 = 0x420; // Pacing (X/Y) Fractional Timer
const TIMER1 = 0x424; // Pacing (X/Y) Fractional Timer
const TIMER2 = 0x428; // Pacing (X/Y) Fractional Timer
const TIMER3 = 0x42c; // Pacing (X/Y) Fractional Timer
const MULTI_CHAN_TRIGGER = 0x430; // Trigger one or more channels simultaneously
const SNIFF_CTRL = 0x434; // Sniffer Control
const SNIFF_DATA = 0x438; // Data accumulator for sniff hardware
const FIFO_LEVELS = 0x440; // Debug RAF, WAF, TDF levels
const CHAN_ABORT = 0x444; // Abort an in-progress transfer sequence on one or more channels
const N_CHANNELS = 0x448;

// CHn_CTRL_TRIG bits
const AHB_ERROR = 1 << 31;
const READ_ERROR = 1 << 30;
const WRITE_ERROR = 1 << 29;
const BUSY = 1 << 24;
const SNIFF_EN = 1 << 23;
const BSWAP = 1 << 22;
const IRQ_QUIET = 1 << 21;
const TREQ_SEL_MASK = 0x3f;
const TREQ_SEL_SHIFT = 15;
const CHAIN_TO_MASK = 0xf;
const CHAIN_TO_SHIFT = 11;
const RING_SEL = 1 << 10;
const RING_SIZE_MASK = 0xf;
const RING_SIZE_SHIFT = 6;
const INCR_WRITE = 1 << 5;
const INCR_READ = 1 << 4;
const DATA_SIZE_MASK = 0x3;
const DATA_SIZE_SHIFT = 2;
const HIGH_PRIORITY = 1 << 1;
const EN = 1 << 0;
const CHn_CTRL_TRIG_WRITE_MASK = 0xffffff;
const CHn_CTRL_TRIG_WC_MASK = READ_ERROR | WRITE_ERROR;

// SNIFF_CTRL 필드 (표 147). 비트 31:12는 예약이라 저장하지 않는다.
const SNIFF_CTRL_MASK = 0xfff;
const SNIFF_CTRL_EN = 1 << 0;
const SNIFF_CTRL_DMACH_SHIFT = 1;
const SNIFF_CTRL_DMACH_MASK = 0xf;
const SNIFF_CTRL_CALC_SHIFT = 5;
const SNIFF_CTRL_CALC_MASK = 0xf;
const SNIFF_CTRL_BSWAP = 1 << 9;
const SNIFF_CTRL_OUT_REV = 1 << 10;
const SNIFF_CTRL_OUT_INV = 1 << 11;

enum SniffCalc {
  CRC32 = 0,
  CRC32R = 1,
  CRC16 = 2,
  CRC16R = 3,
  Even = 14,
  Sum = 15,
}

const CRC32_POLY = 0x04c11db7; // IEEE 802.3
const CRC16_POLY = 0x1021; // CCITT

function swap16(value: number) {
  return ((value & 0xff) << 8) | ((value >>> 8) & 0xff);
}

function swap32(value: number) {
  return (
    (((value & 0x000000ff) << 24) |
      ((value & 0x0000ff00) << 8) |
      ((value & 0x00ff0000) >>> 8) |
      ((value >>> 24) & 0xff)) >>>
    0
  );
}

/** `bits`비트 폭 값의 비트 순서를 뒤집는다. */
function reverseBits(value: number, bits: number) {
  return bitReverse(value) >>> (32 - bits);
}

/** 상위 비트부터 `bits`비트를 CRC 레지스터(`width`비트)에 넣는다. */
function crcFeed(register: number, data: number, bits: number, width: number, poly: number) {
  const mask = width === 32 ? 0xffffffff : (1 << width) - 1;
  for (let i = bits - 1; i >= 0; i--) {
    const feedback = ((register >>> (width - 1)) ^ (data >>> i)) & 1;
    register = (register << 1) & mask;
    if (feedback) {
      register ^= poly;
    }
  }
  return register >>> 0;
}

function parity(value: number) {
  value ^= value >>> 16;
  value ^= value >>> 8;
  value ^= value >>> 4;
  value ^= value >>> 2;
  value ^= value >>> 1;
  return value & 1;
}

export class RPDMAChannel {
  private ctrl = 0;
  private readAddr = 0;
  private writeAddr = 0;
  private transCount = 0;
  private dreqCounter = 0;
  private transCountReload = 0;
  private treqValue = 0;
  private dataSize = 1;
  private chainTo = 0;
  private ringMask = 0;
  /** 전송한 데이터(채널 BSWAP 적용 뒤)를 돌려준다. sniffer가 이 값을 본다. */
  private transferFn: () => number = () => 0;
  private transferAlarm;

  constructor(
    readonly dma: RPDMA,
    readonly rp2040: RP2040,
    readonly index: number,
  ) {
    this.transferAlarm = rp2040.clock.createAlarm(this.transfer);
    this.reset();
  }

  start() {
    if (!(this.ctrl & EN) || this.ctrl & BUSY) {
      return;
    }
    this.ctrl |= BUSY;
    this.transCount = this.transCountReload;
    if (this.transCount) {
      this.scheduleTransfer();
    }
  }

  get treq() {
    return this.treqValue;
  }

  get active() {
    return this.ctrl & EN && this.ctrl & BUSY;
  }

  transfer8 = () => {
    const { rp2040 } = this;
    const data = rp2040.readUint8(this.readAddr);
    rp2040.writeUint8(this.writeAddr, data);
    return data;
  };

  transfer16 = () => {
    const { rp2040 } = this;
    const data = rp2040.readUint16(this.readAddr);
    rp2040.writeUint16(this.writeAddr, data);
    return data;
  };

  transferSwap16 = () => {
    const { rp2040 } = this;
    const data = swap16(rp2040.readUint16(this.readAddr));
    rp2040.writeUint16(this.writeAddr, data);
    return data;
  };

  transfer32 = () => {
    const { rp2040 } = this;
    const data = rp2040.readUint32(this.readAddr) >>> 0;
    rp2040.writeUint32(this.writeAddr, data);
    return data;
  };

  transferSwap32 = () => {
    const { rp2040 } = this;
    const data = swap32(rp2040.readUint32(this.readAddr));
    rp2040.writeUint32(this.writeAddr, data);
    return data;
  };

  transfer = () => {
    const { ctrl, dataSize, ringMask } = this;
    const data = this.transferFn();
    if (ctrl & SNIFF_EN) {
      this.dma.sniff(this.index, data, dataSize * 8);
    }
    if (ctrl & INCR_READ) {
      if (ringMask && !(ctrl & RING_SEL)) {
        this.readAddr = (this.readAddr & ~ringMask) | ((this.readAddr + dataSize) & ringMask);
      } else {
        this.readAddr += dataSize;
      }
    }
    if (ctrl & INCR_WRITE) {
      if (ringMask && ctrl & RING_SEL) {
        this.writeAddr = (this.writeAddr & ~ringMask) | ((this.writeAddr + dataSize) & ringMask);
      } else {
        this.writeAddr += dataSize;
      }
    }
    this.transCount--;
    if (this.transCount > 0) {
      this.scheduleTransfer();
    } else {
      this.ctrl &= ~BUSY;
      if (!(this.ctrl & IRQ_QUIET)) {
        this.dma.intRaw |= 1 << this.index;
        this.dma.checkInterrupts();
      }
      if (this.chainTo !== this.index) {
        this.dma.channels[this.chainTo]?.start();
      }
    }
  };

  scheduleTransfer() {
    if (this.dma.dreq[this.treqValue] || this.treqValue === TREQ.Permanent) {
      this.transferAlarm.schedule(0);
    } else {
      const delay = this.dma.getTimer(this.treqValue);
      if (delay) {
        this.transferAlarm.schedule(delay * 1000);
      }
    }
  }

  abort() {
    this.ctrl &= ~BUSY;
    this.transferAlarm.cancel();
  }

  readUint32(offset: number) {
    switch (offset) {
      case CHn_READ_ADDR:
      case CHn_AL1_READ_ADDR:
      case CHn_AL2_READ_ADDR:
      case CHn_AL3_READ_ADDR_TRIG:
        return this.readAddr;

      case CHn_WRITE_ADDR:
      case CHn_AL1_WRITE_ADDR:
      case CHn_AL2_WRITE_ADDR_TRIG:
      case CHn_AL3_WRITE_ADDR:
        return this.writeAddr;

      case CHn_TRANS_COUNT:
      case CHn_AL1_TRANS_COUNT_TRIG:
      case CHn_AL2_TRANS_COUNT:
      case CHn_AL3_TRANS_COUNT:
        return this.transCount;

      case CHn_CTRL_TRIG:
      case CHn_AL1_CTRL:
      case CHn_AL2_CTRL:
      case CHn_AL3_CTRL:
        return this.ctrl;

      case CHn_DBG_CTDREQ:
        return this.dreqCounter;

      case CHn_DBG_TCR:
        return this.transCountReload;
    }

    return 0;
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case CHn_READ_ADDR:
      case CHn_AL1_READ_ADDR:
      case CHn_AL2_READ_ADDR:
      case CHn_AL3_READ_ADDR_TRIG:
        this.readAddr = value;
        break;

      case CHn_WRITE_ADDR:
      case CHn_AL1_WRITE_ADDR:
      case CHn_AL2_WRITE_ADDR_TRIG:
      case CHn_AL3_WRITE_ADDR:
        this.writeAddr = value;
        break;

      case CHn_TRANS_COUNT:
      case CHn_AL1_TRANS_COUNT_TRIG:
      case CHn_AL2_TRANS_COUNT:
      case CHn_AL3_TRANS_COUNT:
        this.transCountReload = value;
        break;

      case CHn_CTRL_TRIG:
      case CHn_AL1_CTRL:
      case CHn_AL2_CTRL:
      case CHn_AL3_CTRL: {
        this.ctrl = (this.ctrl & ~CHn_CTRL_TRIG_WRITE_MASK) | (value & CHn_CTRL_TRIG_WRITE_MASK);
        this.ctrl &= ~(value & CHn_CTRL_TRIG_WC_MASK); // Handle write-clear (WC) bits
        this.treqValue = (this.ctrl >> TREQ_SEL_SHIFT) & TREQ_SEL_MASK;
        this.chainTo = (this.ctrl >> CHAIN_TO_SHIFT) & CHAIN_TO_MASK;
        const ringSize = (this.ctrl >> RING_SIZE_SHIFT) & RING_SIZE_MASK;
        this.ringMask = ringSize ? (1 << ringSize) - 1 : 0;
        switch ((this.ctrl >> DATA_SIZE_SHIFT) & DATA_SIZE_MASK) {
          case 1:
            this.dataSize = 2;
            this.transferFn = this.ctrl & BSWAP ? this.transferSwap16 : this.transfer16;
            break;
          case 2:
            this.dataSize = 4;
            this.transferFn = this.ctrl & BSWAP ? this.transferSwap32 : this.transfer32;
            break;
          case 0:
          default:
            this.transferFn = this.transfer8;
            this.dataSize = 1;
        }
        if (this.ctrl & EN && this.ctrl & BUSY) {
          this.scheduleTransfer();
        }
        if (!(this.ctrl & EN)) {
          this.transferAlarm.cancel();
        }
        break;
      }

      case CHn_DBG_CTDREQ:
        this.dreqCounter = 0;
        break;
    }

    if (
      offset === CHn_AL3_READ_ADDR_TRIG ||
      offset === CHn_AL2_WRITE_ADDR_TRIG ||
      offset === CHn_AL1_TRANS_COUNT_TRIG ||
      offset === CHn_CTRL_TRIG
    ) {
      if (value) {
        this.start();
      } else if (this.ctrl & IRQ_QUIET) {
        // Null trigger interrupts
        this.dma.intRaw |= 1 << this.index;
        this.dma.checkInterrupts();
      }
    }
  }

  /** 채널을 리셋값으로 돌린다. 예약한 전송도 취소한다. CTRL의 CHAIN_TO 리셋값은 자기 채널 번호다. */
  reset() {
    this.transferAlarm.cancel();
    this.ctrl = 0;
    this.readAddr = 0;
    this.writeAddr = 0;
    this.transCount = 0;
    this.dreqCounter = 0;
    this.transCountReload = 0;
    this.writeUint32(CHn_CTRL_TRIG, this.index << CHAIN_TO_SHIFT);
  }
}

export class RPDMA extends BasePeripheral implements Peripheral {
  readonly channels = [
    new RPDMAChannel(this, this.rp2040, 0),
    new RPDMAChannel(this, this.rp2040, 1),
    new RPDMAChannel(this, this.rp2040, 2),
    new RPDMAChannel(this, this.rp2040, 3),
    new RPDMAChannel(this, this.rp2040, 4),
    new RPDMAChannel(this, this.rp2040, 5),
    new RPDMAChannel(this, this.rp2040, 6),
    new RPDMAChannel(this, this.rp2040, 7),
    new RPDMAChannel(this, this.rp2040, 8),
    new RPDMAChannel(this, this.rp2040, 9),
    new RPDMAChannel(this, this.rp2040, 10),
    new RPDMAChannel(this, this.rp2040, 11),
  ];

  intRaw = 0;
  private intEnable0 = 0;
  private intForce0 = 0;
  private intEnable1 = 0;
  private intForce1 = 0;
  private timer0 = 0;
  private timer1 = 0;
  private timer2 = 0;
  private timer3 = 0;
  private sniffCtrl = 0;
  private sniffData = 0;

  readonly dreq: boolean[] = Array(DREQChannel.DREQ_MAX);

  /**
   * 모든 채널과 인터럽트·페이싱 타이머·sniffer 레지스터를 리셋값으로 돌린다.
   * DREQ는 모두 내린다. RP2040.reset()은 DMA를 먼저 리셋하고, 뒤이어 리셋되는 주변장치가 자기 DREQ를 다시 정한다.
   */
  reset() {
    this.dreq.fill(false);
    for (const channel of this.channels) {
      channel.reset();
    }
    this.intRaw = 0;
    this.intEnable0 = 0;
    this.intForce0 = 0;
    this.intEnable1 = 0;
    this.intForce1 = 0;
    this.timer0 = 0;
    this.timer1 = 0;
    this.timer2 = 0;
    this.timer3 = 0;
    this.sniffCtrl = 0;
    this.sniffData = 0;
    this.checkInterrupts();
  }

  get intStatus0() {
    return (this.intRaw & this.intEnable0) | this.intForce0;
  }

  get intStatus1() {
    return (this.intRaw & this.intEnable1) | this.intForce1;
  }

  readUint32(offset: number) {
    if ((offset & 0x7ff) < CHANNEL_REGISTERS_SIZE) {
      const channelIndex = (offset & 0x7ff) >> 6;
      return this.channels[channelIndex].readUint32(offset & CHANNEL_REGISTERS_MASK);
    }
    switch (offset) {
      case TIMER0:
        return this.timer0;
      case TIMER1:
        return this.timer1;
      case TIMER2:
        return this.timer2;
      case TIMER3:
        return this.timer3;
      case INTR:
        return this.intRaw;
      case INTE0:
        return this.intEnable0;
      case INTF0:
        return this.intForce0;
      case INTS0:
        return this.intStatus0;
      case INTE1:
        return this.intEnable1;
      case INTF1:
        return this.intForce1;
      case INTS1:
        return this.intStatus1;
      case SNIFF_CTRL:
        return this.sniffCtrl;
      case SNIFF_DATA: {
        // OUT_REV·OUT_INV는 읽는 값만 바꾼다. 내부 누산값은 그대로 둔다(표 147).
        let value = this.sniffData;
        if (this.sniffCtrl & SNIFF_CTRL_OUT_REV) {
          value = bitReverse(value);
        }
        if (this.sniffCtrl & SNIFF_CTRL_OUT_INV) {
          value = ~value >>> 0;
        }
        return value;
      }
      case N_CHANNELS:
        return this.channels.length;
    }
    return super.readUint32(offset);
  }

  /**
   * SNIFF_DATA의 원자적 SET·CLR·XOR은 누산값에 바로 적용한다(데이터시트 §2.1.2).
   * 기본 구현은 읽은 값으로 계산하므로 OUT_REV·OUT_INV가 켜져 있으면 변환된 값이 저장된다.
   */
  writeUint32Atomic(offset: number, value: number, atomicType: number) {
    if (offset === SNIFF_DATA && atomicType !== 0) {
      this.sniffData = atomicUpdate(this.sniffData, atomicType, value) >>> 0;
      return;
    }
    super.writeUint32Atomic(offset, value, atomicType);
  }

  writeUint32(offset: number, value: number) {
    if ((offset & 0x7ff) < CHANNEL_REGISTERS_SIZE) {
      const channelIndex = (offset & 0x7ff) >> 6;
      this.channels[channelIndex].writeUint32(offset & CHANNEL_REGISTERS_MASK, value);
      return;
    }
    switch (offset) {
      case TIMER0:
        this.timer0 = value;
        return;
      case TIMER1:
        this.timer1 = value;
        return;
      case TIMER2:
        this.timer2 = value;
        return;
      case TIMER3:
        this.timer3 = value;
        return;
      case INTR:
      case INTS0:
      case INTS1:
        this.intRaw &= ~this.rawWriteValue;
        this.checkInterrupts();
        return;
      case INTE0:
        this.intEnable0 = value & 0xffff;
        this.checkInterrupts();
        return;
      case INTF0:
        this.intForce0 = value & 0xffff;
        this.checkInterrupts();
        return;
      case INTE1:
        this.intEnable1 = value & 0xffff;
        this.checkInterrupts();
        return;
      case INTF1:
        this.intForce1 = value & 0xffff;
        this.checkInterrupts();
        return;
      case SNIFF_CTRL:
        this.sniffCtrl = value & SNIFF_CTRL_MASK;
        return;
      case SNIFF_DATA:
        this.sniffData = value >>> 0;
        return;
      case MULTI_CHAN_TRIGGER:
        for (const chan of this.channels) {
          if (value & (1 << chan.index)) {
            chan.start();
          }
        }
        return;
      case CHAN_ABORT:
        for (const chan of this.channels) {
          if (value & (1 << chan.index)) {
            chan.abort();
          }
        }
        return;
      default:
        super.writeUint32(offset, value);
    }
  }

  /**
   * 채널이 전송한 데이터를 sniffer에 넣는다(데이터시트 §2.5.5.2, 표 147·148).
   * 호출하는 쪽이 채널 CTRL.SNIFF_EN을 확인한다. 여기서는 sniffer 켜짐과 관찰 채널을 확인한다.
   *
   * 데이터시트에 없어 정한 가정:
   * - 8·16비트 전송은 전송한 크기(`bits`) 그대로 계산한다. 32비트로 넓히지 않는다.
   * - CRC32·CRC16은 상위 비트부터 넣는다. "R"은 전송 크기 안에서 비트를 뒤집어 넣는다.
   *   리틀 엔디언 바이트열을 전송 크기와 무관하게 같은 결과로 처리한다.
   * - CRC16은 SNIFF_DATA 하위 16비트를 레지스터로 쓰고 결과 상위 16비트를 0으로 둔다.
   * - EVEN은 시드의 비트 0에 데이터의 패리티를 더한다. 나머지 시드 비트는 버린다.
   * - 정의되지 않은 CALC 값(4~13)은 누산값을 바꾸지 않는다.
   * - BSWAP은 입력에 적용한다. §2.5.5.2는 byte swap을 결과 표시 변환으로 나열하지만 표 147 설명을 따른다.
   */
  sniff(channelIndex: number, data: number, bits: number) {
    const ctrl = this.sniffCtrl;
    if (
      !(ctrl & SNIFF_CTRL_EN) ||
      ((ctrl >>> SNIFF_CTRL_DMACH_SHIFT) & SNIFF_CTRL_DMACH_MASK) !== channelIndex
    ) {
      return;
    }
    if (ctrl & SNIFF_CTRL_BSWAP) {
      // 채널 BSWAP은 이미 적용된 뒤의 데이터다. 둘을 함께 켜면 원래 순서로 돌아간다.
      data = bits === 32 ? swap32(data) : bits === 16 ? swap16(data) : data;
    }
    const acc = this.sniffData;
    switch ((ctrl >>> SNIFF_CTRL_CALC_SHIFT) & SNIFF_CTRL_CALC_MASK) {
      case SniffCalc.CRC32:
        this.sniffData = crcFeed(acc, data, bits, 32, CRC32_POLY);
        break;
      case SniffCalc.CRC32R:
        this.sniffData = crcFeed(acc, reverseBits(data, bits), bits, 32, CRC32_POLY);
        break;
      case SniffCalc.CRC16:
        this.sniffData = crcFeed(acc & 0xffff, data, bits, 16, CRC16_POLY);
        break;
      case SniffCalc.CRC16R:
        this.sniffData = crcFeed(acc & 0xffff, reverseBits(data, bits), bits, 16, CRC16_POLY);
        break;
      case SniffCalc.Even:
        this.sniffData = (acc & 1) ^ parity(data);
        break;
      case SniffCalc.Sum:
        this.sniffData = (acc + data) >>> 0;
        break;
    }
  }

  setDREQ(dreqChannel: DREQChannel) {
    const { dreq } = this;
    if (!dreq[dreqChannel]) {
      dreq[dreqChannel] = true;
      for (const channel of this.channels) {
        if (channel.treq === dreqChannel && channel.active) {
          channel.scheduleTransfer();
        }
      }
    }
  }

  clearDREQ(dreqChannel: DREQChannel) {
    this.dreq[dreqChannel] = false;
  }

  /**
   * TREQ 사이 간격을 µs로 돌려준다. 0은 TREQ를 내지 않는다는 뜻이다.
   * - 데이터시트 §2.5 TIMER0~3 레지스터: TREQ 속도는 (X/Y) * clk_sys다.
   * - 같은 설명에 따라 TREQ는 clk_sys 한 주기에 한 번까지만 낸다. 간격은 최소 clk_sys 1주기다.
   * - X=0이면 속도가 0이다.
   * - Y=0의 동작은 데이터시트에 없다. 이 구현은 TREQ를 내지 않는 것으로 둔다.
   */
  getTimer(treq: TREQ) {
    let dividend = 0,
      divisor = 1;
    switch (treq) {
      case TREQ.Permanent:
        dividend = 1;
        divisor = 1;
        break;
      case TREQ.Timer0:
        dividend = this.timer0 >>> 16;
        divisor = this.timer0 & 0xffff;
        break;
      case TREQ.Timer1:
        dividend = this.timer1 >>> 16;
        divisor = this.timer1 & 0xffff;
        break;
      case TREQ.Timer2:
        dividend = this.timer2 >>> 16;
        divisor = this.timer2 & 0xffff;
        break;
      case TREQ.Timer3:
        dividend = this.timer3 >>> 16;
        divisor = this.timer3 & 0xffff;
        break;
    }
    if (dividend === 0 || divisor === 0) {
      return 0;
    }
    const cycles = Math.max(divisor / dividend, 1);
    return (cycles * 1e6) / this.rp2040.clocks.frequency('sys');
  }

  checkInterrupts() {
    this.rp2040.setInterrupt(IRQ.DMA_IRQ0, !!this.intStatus0);
    this.rp2040.setInterrupt(IRQ.DMA_IRQ1, !!this.intStatus1);
  }
}
