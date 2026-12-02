import { BasePeripheral, Peripheral } from './peripheral.js';
import { SPIFlash } from './spi-flash.js';

/* See RP2040 datasheet sect 4.10.13 */
const SSI_CTRLR0 = 0x00000000;
const SSI_CTRLR1 = 0x00000004;
const SSI_SSIENR = 0x00000008;
const SSI_MWCR = 0x0000000c;
const SSI_SER = 0x00000010;
const SSI_BAUDR = 0x00000014;
const SSI_TXFTLR = 0x00000018;
const SSI_RXFTLR = 0x0000001c;
const SSI_TXFLR = 0x00000020;
const SSI_RXFLR = 0x00000024;
const SSI_SR = 0x00000028;
const SSI_SR_TFNF_BITS = 0x00000002;
const SSI_SR_TFE_BITS = 0x00000004;
const SSI_SR_RFNE_BITS = 0x00000008;
const SSI_SR_RFF_BITS = 0x00000010;
const SSI_IMR = 0x0000002c;
const SSI_ISR = 0x00000030;
const SSI_RISR = 0x00000034;
const SSI_TXOICR = 0x00000038;
const SSI_RXOICR = 0x0000003c;
const SSI_RXUICR = 0x00000040;
const SSI_MSTICR = 0x00000044;
const SSI_ICR = 0x00000048;
const SSI_DMACR = 0x0000004c;
const SSI_DMATDLR = 0x00000050;
const SSI_DMARDLR = 0x00000054;
/** Identification register */
const SSI_IDR = 0x00000058;
const SSI_VERSION_ID = 0x0000005c;
const SSI_DR0 = 0x00000060;
const SSI_RX_SAMPLE_DLY = 0x000000f0;
const SSI_SPI_CTRL_R0 = 0x000000f4;
const SSI_TXD_DRIVE_EDGE = 0x000000f8;

// 수신 FIFO는 16단이다(표 612 RXFLR 설명).
const RX_FIFO_DEPTH = 16;
const CTRLR0_DFS_SHIFT = 16;
const CTRLR0_DFS_MASK = 0x1f;
const CTRLR0_TMOD_SHIFT = 8;
const CTRLR0_TMOD_MASK = 0x3;
const TMOD_TX_ONLY = 1;
// SPI_CTRLR0 리셋값. XIP_CMD[31:24]가 0x03이다(SSI 레지스터 표).
const SPI_CTRLR0_RESET = 0x03000000;

/**
 * QSPI flash 컨트롤러(SSI). DR0에 쓴 프레임은 바로 전송을 끝내고 응답을 수신 FIFO에 넣는다.
 * 전송 시간은 모델링하지 않는다. 그래서 SR의 BUSY는 항상 0이고 TFE·TFNF는 항상 1이다.
 * 프레임은 SPI flash 모델로 전달하고, flash 배열은 XIP 읽기와 같은 배열이다.
 */
export class RPSSI extends BasePeripheral implements Peripheral {
  readonly flashDevice = new SPIFlash(this.rp2040.flash);
  private readonly rxFifo: number[] = [];
  // SER로 구동하는 CS(ss_n)가 내려간 구간. 첫 프레임이 열고, 펌웨어가 SR로 유휴를 확인하면 닫는다.
  private burstOpen = false;
  private ser = 0;
  private baudr = 0;
  private crtlr0 = 0;
  private crtlr1 = 0;
  private ssienr = 0;
  private spictlr0 = SPI_CTRLR0_RESET;
  private rxsampldly = 0;
  private txddriveedge = 0;

  /** 레지스터와 수신 FIFO를 리셋값으로 돌리고 flash 칩의 휘발성 상태를 지운다. */
  reset() {
    this.rxFifo.length = 0;
    this.burstOpen = false;
    this.ser = 0;
    this.baudr = 0;
    this.crtlr0 = 0;
    this.crtlr1 = 0;
    this.ssienr = 0;
    this.spictlr0 = SPI_CTRLR0_RESET;
    this.rxsampldly = 0;
    this.txddriveedge = 0;
    this.flashDevice.reset();
  }

  /**
   * SSI가 `ss_o_n`을 내리고 있는지 알려준다(§4.10.2.1). IO_QSPI의 `xip_ss_n` 기능이 이 값을 pad로 보낸다.
   * 하드웨어는 송신 FIFO가 빌 때 CS를 올리므로, 전송을 끝낸 뒤 SR로 유휴를 확인하면 올린 것으로 본다.
   */
  get chipSelectAsserted() {
    return !!(this.ssienr & 1) && !!(this.ser & 1) && this.burstOpen;
  }

  /** 핀 레벨이 바뀌었을 수 있을 때 호출한다. 올라가면 명령을 확정하고 내려가면 새 명령을 시작한다. */
  updateChipSelect() {
    if (this.rp2040.ioQspi.ssPadHigh) {
      this.flashDevice.deselect();
    } else {
      this.flashDevice.select();
    }
  }

  private pushFrame(value: number) {
    const bits = ((this.crtlr0 >> CTRLR0_DFS_SHIFT) & CTRLR0_DFS_MASK) + 1;
    const byteCount = Math.ceil(bits / 8);
    // 프레임은 상위 바이트부터 나간다. 응답도 같은 배치로 모은다.
    let response = 0;
    for (let index = byteCount - 1; index >= 0; index--) {
      const received = this.flashDevice.transfer((value >>> (index * 8)) & 0xff);
      response = ((response << 8) | received) >>> 0;
    }
    if (((this.crtlr0 >> CTRLR0_TMOD_SHIFT) & CTRLR0_TMOD_MASK) === TMOD_TX_ONLY) {
      return;
    }
    if (this.rxFifo.length < RX_FIFO_DEPTH) {
      this.rxFifo.push(bits >= 32 ? response : response & ((1 << bits) - 1));
    }
  }

  protected peekUint32(offset: number) {
    // SSI_DR0은 읽으면 RX FIFO에서 꺼내고, SSI_SR은 읽으면 열린 전송의 CS를 올린다.
    return offset === SSI_DR0 || offset === SSI_SR ? 0 : super.peekUint32(offset);
  }

  readUint32(offset: number) {
    switch (offset) {
      case SSI_TXFLR:
        return 0;
      case SSI_RXFLR:
        return this.rxFifo.length;
      case SSI_SER:
        return this.ser;
      case SSI_CTRLR0:
        return this.crtlr0; /*  & 0x017FFFFF = b23,b25..31 reserved */
      case SSI_CTRLR1:
        return this.crtlr1;
      case SSI_SSIENR:
        return this.ssienr;
      case SSI_BAUDR:
        return this.baudr;
      case SSI_SR: {
        const rxCount = this.rxFifo.length;
        const status =
          SSI_SR_TFE_BITS |
          SSI_SR_TFNF_BITS |
          (rxCount > 0 ? SSI_SR_RFNE_BITS : 0) |
          (rxCount >= RX_FIFO_DEPTH ? SSI_SR_RFF_BITS : 0);
        if (this.burstOpen) {
          // 전송이 끝나 유휴를 확인했으므로 CS가 올라간다.
          this.burstOpen = false;
          this.updateChipSelect();
        }
        return status;
      }
      case SSI_IDR:
        return 0x51535049;
      case SSI_VERSION_ID:
        return 0x3430312a;
      case SSI_RX_SAMPLE_DLY:
        return this.rxsampldly;
      case SSI_TXD_DRIVE_EDGE:
        return this.txddriveedge;
      case SSI_SPI_CTRL_R0:
        return this.spictlr0; /* b6,7,10,19..23 reserved */
      case SSI_DR0:
        // 수신 FIFO가 비어 있으면 0을 읽는다.
        return this.rxFifo.shift() ?? 0;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case SSI_TXFLR:
      case SSI_RXFLR:
        // 읽기 전용이다(표 612). 쓰기는 무시한다.
        return;
      case SSI_SER:
        this.ser = value;
        this.updateChipSelect();
        return;
      case SSI_CTRLR0:
        this.crtlr0 = value; /*  & 0x017FFFFF = b23,b25..31 reserved */
        return;
      case SSI_CTRLR1:
        this.crtlr1 = value;
        return;
      case SSI_SSIENR:
        this.ssienr = value & 1;
        if (!this.ssienr) {
          // SSI를 끄면 FIFO가 비고 CS가 올라간다.
          this.rxFifo.length = 0;
          this.burstOpen = false;
        }
        this.updateChipSelect();
        return;
      case SSI_BAUDR:
        this.baudr = value;
        return;
      case SSI_RX_SAMPLE_DLY:
        this.rxsampldly = value & 0xff;
        return;
      case SSI_TXD_DRIVE_EDGE:
        this.txddriveedge = value & 0xff;
        return;
      case SSI_SPI_CTRL_R0:
        this.spictlr0 = value;
        return;
      case SSI_DR0:
        // SSI가 꺼져 있으면 프레임은 버려진다.
        if (this.ssienr) {
          this.burstOpen = true;
          this.updateChipSelect();
          this.pushFrame(value >>> 0);
        }
        return;
      default:
        super.writeUint32(offset, value);
    }
  }
}
