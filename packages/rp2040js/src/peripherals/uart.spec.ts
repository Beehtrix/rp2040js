import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';
import { DREQChannel } from './dma.js';
import { RPUART } from './uart.js';

const UARTIBRD = 0x24;
const UARTFBRD = 0x28;
const OFFSET_UARTLCR_H = 0x2c;
const UARTCR = 0x30;
const UARTDMACR = 0x48;

// UARTCR·UARTDMACR 비트
const UARTEN = 1 << 0;
const TXE = 1 << 8;
const RXE = 1 << 9;
const RXDMAE = 1 << 0;
const TXDMAE = 1 << 1;
const DMAONERR = 1 << 2;

const UART0_DR = 0x40034000;
const DMA_CH0_READ_ADDR = 0x50000000;
const DMA_CH0_WRITE_ADDR = 0x50000004;
const DMA_CH0_TRANS_COUNT = 0x50000008;
const DMA_CH0_CTRL_TRIG = 0x5000000c;
const DMA_EN = 1 << 0;
const DMA_INCR_WRITE = 1 << 5;
const DMA_TREQ_SEL_SHIFT = 15;
const DMA_BUSY = 1 << 24;
const DEST_ADDR = 0x20001000;

describe('UART', () => {
  it('should correctly return wordLength based on UARTLCR_H value', () => {
    const rp2040 = new RP2040();
    const uart = new RPUART(rp2040, 'UART', 0, { rx: 0, tx: 0 });
    uart.writeUint32(OFFSET_UARTLCR_H, 0x70);
    expect(uart.wordLength).toEqual(8);
  });

  it('should correctly calculate the baud rate based on UARTIBRD, UARTFBRD values', () => {
    const rp2040 = new RP2040();
    const uart = new RPUART(rp2040, 'UART', 0, { rx: 0, tx: 0 });
    uart.writeUint32(UARTIBRD, 67); // Values taken from example in section 4.2.7.1. of the datasheet
    uart.writeUint32(UARTFBRD, 52);
    expect(uart.baudRate).toEqual(115207);
  });

  // UARTDMACR과 UART DREQ 계약을 고정한다(데이터시트 §4.2.5, §4.2.8 Table 460).
  // - RX DREQ는 UARTEN·RXDMAE와 RX FIFO 상태를 따른다.
  // - TX DREQ는 UARTEN·TXDMAE를 따른다.
  // MockClock은 advance()로만 진행하므로 DMA 전송 시점이 결정적이다.
  describe('UARTDMACR와 DMA 요청(DREQ)', () => {
    // UARTEN·TXE·RXE를 켠 UART0을 만든다. UARTDMACR은 0인 채로 둔다.
    function createUart() {
      const rp2040 = new RP2040(new MockClock());
      const uart = rp2040.uart[0];
      uart.writeUint32(UARTCR, UARTEN | TXE | RXE);
      return { rp2040, uart };
    }

    it('UARTDMACR이 RXDMAE·TXDMAE·DMAONERR만 저장하고 읽힌다', () => {
      // 데이터시트 §4.2.8 Table 460: 비트 31:3은 예약이다.
      const { uart } = createUart();
      expect(uart.readUint32(UARTDMACR)).toEqual(0);
      uart.writeUint32(UARTDMACR, 0xffff_ffff);
      expect(uart.readUint32(UARTDMACR)).toEqual(RXDMAE | TXDMAE | DMAONERR);
    });

    it('RX DREQ는 RXDMAE가 켜져 있고 RX FIFO에 문자가 있을 때만 켜진다', () => {
      // 데이터시트 §4.2.5: UARTRXDMASREQ는 RX FIFO에 문자가 있고 RXDMAE가 1일 때 켜진다.
      const { rp2040, uart } = createUart();
      const { dreq } = rp2040.dma;

      uart.feedByte(0x41);
      expect(dreq[DREQChannel.DREQ_UART0_RX]).toBeFalsy();

      uart.writeUint32(UARTDMACR, RXDMAE);
      expect(dreq[DREQChannel.DREQ_UART0_RX]).toBe(true);

      uart.readUint32(0); // UARTDR을 읽어 FIFO를 비운다.
      expect(dreq[DREQChannel.DREQ_UART0_RX]).toBe(false);

      uart.feedByte(0x42);
      expect(dreq[DREQChannel.DREQ_UART0_RX]).toBe(true);

      uart.writeUint32(UARTDMACR, 0);
      expect(dreq[DREQChannel.DREQ_UART0_RX]).toBe(false);
    });

    it('FIFO에 문자가 둘 이상이면 마지막 문자를 읽을 때까지 RX DREQ가 유지된다', () => {
      const { rp2040, uart } = createUart();
      uart.writeUint32(UARTDMACR, RXDMAE);
      uart.feedByte(1);
      uart.feedByte(2);
      uart.readUint32(0);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_RX]).toBe(true);
      uart.readUint32(0);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_RX]).toBe(false);
    });

    it('UARTEN을 끄면 RX·TX DREQ가 모두 꺼진다', () => {
      // 데이터시트 §4.2.5: UART가 꺼지면 모든 요청 신호가 꺼진다.
      const { rp2040, uart } = createUart();
      uart.writeUint32(UARTDMACR, RXDMAE | TXDMAE);
      uart.feedByte(0x41);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_RX]).toBe(true);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_TX]).toBe(true);

      uart.writeUint32(UARTCR, TXE | RXE);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_RX]).toBe(false);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_TX]).toBe(false);
    });

    it('UARTEN을 켜면 이미 FIFO에 있는 문자의 RX DREQ가 켜진다', () => {
      const { rp2040, uart } = createUart();
      uart.writeUint32(UARTCR, TXE | RXE);
      uart.writeUint32(UARTDMACR, RXDMAE);
      uart.feedByte(0x41);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_RX]).toBe(false);
      uart.writeUint32(UARTCR, UARTEN | TXE | RXE);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_RX]).toBe(true);
    });

    it('TX DREQ는 TXDMAE가 켜져 있을 때만 켜진다', () => {
      // 데이터시트 §4.2.5: TXDMAE가 0이면 TX 요청 신호가 꺼진다. TX FIFO는 항상 비어 있는 것으로 모델링한다.
      const { rp2040, uart } = createUart();
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_TX]).toBeFalsy();
      uart.writeUint32(UARTDMACR, TXDMAE);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_TX]).toBe(true);
      uart.writeUint32(UARTDMACR, 0);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_TX]).toBe(false);
    });

    it('UART1은 UART1의 DREQ 번호를 쓴다', () => {
      const rp2040 = new RP2040(new MockClock());
      const uart = rp2040.uart[1];
      uart.writeUint32(UARTCR, UARTEN | TXE | RXE);
      uart.writeUint32(UARTDMACR, RXDMAE | TXDMAE);
      uart.feedByte(0x41);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART1_RX]).toBe(true);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART1_TX]).toBe(true);
      expect(rp2040.dma.dreq[DREQChannel.DREQ_UART0_RX]).toBeFalsy();
    });

    it('DMA 채널이 문자가 도착하는 만큼 UARTDR에서 읽어 메모리에 쓴다', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      const uart = rp2040.uart[0];
      uart.writeUint32(UARTCR, UARTEN | TXE | RXE);
      uart.writeUint32(UARTDMACR, RXDMAE);

      rp2040.writeUint32(DMA_CH0_READ_ADDR, UART0_DR);
      rp2040.writeUint32(DMA_CH0_WRITE_ADDR, DEST_ADDR);
      rp2040.writeUint32(DMA_CH0_TRANS_COUNT, 3);
      rp2040.writeUint32(
        DMA_CH0_CTRL_TRIG,
        DMA_EN | DMA_INCR_WRITE | (DREQChannel.DREQ_UART0_RX << DMA_TREQ_SEL_SHIFT),
      ); // 데이터 크기는 1바이트(0)

      clock.advance(1000);
      expect(rp2040.readUint32(DMA_CH0_CTRL_TRIG) & DMA_BUSY).toEqual(DMA_BUSY);
      expect(rp2040.readUint32(DMA_CH0_TRANS_COUNT)).toEqual(3);

      uart.feedByte(0x11);
      uart.feedByte(0x22);
      clock.advance(1000);
      expect(rp2040.readUint32(DMA_CH0_TRANS_COUNT)).toEqual(1);
      expect(rp2040.readUint8(DEST_ADDR)).toEqual(0x11);
      expect(rp2040.readUint8(DEST_ADDR + 1)).toEqual(0x22);
      expect(rp2040.readUint32(DMA_CH0_CTRL_TRIG) & DMA_BUSY).toEqual(DMA_BUSY);

      uart.feedByte(0x33);
      clock.advance(1000);
      expect(rp2040.readUint8(DEST_ADDR + 2)).toEqual(0x33);
      expect(rp2040.readUint32(DMA_CH0_CTRL_TRIG) & DMA_BUSY).toEqual(0);
    });
  });
});
