// 별칭(SET·CLR·XOR) 쓰기와 읽기 부작용. 근거는 데이터시트 §2.1.2다.
// - ADC·PIO처럼 칩이 별칭을 직접 처리하는 주변장치는 읽기 없이 적용한다. 읽기 부작용이 없어야 한다.
// - I2C·UART·SPI·SSI는 bus interposer가 별칭 쓰기를 읽기-수정-쓰기로 바꾼다. 읽기 부작용도 일어난다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLEAR = 0x3000;
const ALIASES = [
  { alias: 'XOR', bits: ATOMIC_XOR },
  { alias: 'SET', bits: ATOMIC_SET },
  { alias: 'CLR', bits: ATOMIC_CLEAR },
];

describe('칩이 별칭을 직접 처리하는 주변장치: 별칭 쓰기는 읽기 부작용을 일으키지 않는다', () => {
  it.each(ALIASES)('ADC FIFO $alias 쓰기가 결과를 꺼내지 않는다', ({ bits }) => {
    const CS = 0x4004c000;
    const FCS = 0x4004c008;
    const FIFO = 0x4004c00c;
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    rp2040.writeUint32(FCS, 1); // FCS.EN
    rp2040.writeUint32(CS, (1 << 0) | (1 << 2)); // CS.EN | START_ONE
    clock.advance(2);
    const level = () => (rp2040.readUint32(FCS) >>> 16) & 0xf;
    expect(level()).toBe(1);
    rp2040.writeUint32(FIFO + bits, 0);
    expect(level()).toBe(1);
    expect(rp2040.readUint32(FCS) & (1 << 10)).toBe(0); // UNDER 없음
  });
});

describe('bus interposer를 쓰는 주변장치(UART·SPI·I2C): 별칭 쓰기는 읽기-수정-쓰기라 읽기 부작용이 일어난다', () => {
  it.each(ALIASES)(
    'UARTDR $alias 쓰기는 먼저 UARTDR을 읽어 RX FIFO의 문자를 소비한다',
    ({ bits }) => {
      const rp2040 = new RP2040(new MockClock());
      const uart = rp2040.uart[0];
      uart.writeUint32(0x30, 1 | (1 << 8) | (1 << 9)); // UARTCR: UARTEN | TXE | RXE
      uart.feedByte(0x41);
      rp2040.writeUint32(0x40034000 + 0x0 + bits, 0);
      expect(uart.readUint32(0x3c) & (1 << 4)).toBe(0); // 읽기-수정-쓰기의 읽기로 FIFO가 비었다
    },
  );

  it.each(ALIASES)('SSPDR $alias 쓰기는 먼저 SSPDR을 읽어 RX FIFO의 값을 소비한다', ({ bits }) => {
    const SSPDR = 0x4003c008;
    const SSPSR = 0x4003c00c;
    const RNE = 1 << 2;
    const rp2040 = new RP2040(new MockClock());
    const spi = rp2040.spi[0];
    spi.onTransmit = () => {}; // 전송을 끝내지 않아 별칭 쓰기가 RX FIFO에 값을 더하지 않는다
    rp2040.writeUint32(0x4003c000, 7); // SSPCR0.DSS: 8비트 프레임
    rp2040.writeUint32(0x4003c004, 1 << 1); // SSPCR1.SSE
    rp2040.writeUint32(SSPDR, 1);
    spi.completeTransmit(0x5a);
    expect(rp2040.readUint32(SSPSR) & RNE).toBe(RNE);
    rp2040.writeUint32(SSPDR + bits, 0);
    expect(rp2040.readUint32(SSPSR) & RNE).toBe(0);
  });

  it.each(ALIASES)(
    'IC_DATA_CMD $alias 쓰기는 먼저 IC_DATA_CMD를 읽어 빈 RX FIFO에서 RX_UNDER를 세운다',
    ({ bits }) => {
      const IC_DATA_CMD = 0x40044010;
      const IC_ENABLE = 0x4004406c;
      const IC_RAW_INTR_STAT = 0x40044034;
      const rp2040 = new RP2040(new MockClock());
      rp2040.i2c[0].onStart = () => {};
      rp2040.writeUint32(IC_ENABLE, 1);
      rp2040.writeUint32(IC_DATA_CMD + bits, 0);
      expect(rp2040.readUint32(IC_RAW_INTR_STAT) & 1).toBe(1); // R_RX_UNDER
    },
  );

  it.each(ALIASES)(
    'IC_CLR_RX_UNDER $alias 쓰기는 먼저 IC_CLR_RX_UNDER를 읽어 RX_UNDER를 지운다',
    ({ bits }) => {
      const IC_DATA_CMD = 0x40044010;
      const IC_CLR_RX_UNDER = 0x40044044;
      const IC_ENABLE = 0x4004406c;
      const IC_RAW_INTR_STAT = 0x40044034;
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(IC_ENABLE, 1);
      rp2040.readUint32(IC_DATA_CMD); // 빈 RX FIFO 읽기는 R_RX_UNDER를 세운다
      expect(rp2040.readUint32(IC_RAW_INTR_STAT) & 1).toBe(1);
      rp2040.writeUint32(IC_CLR_RX_UNDER + bits, 0);
      expect(rp2040.readUint32(IC_RAW_INTR_STAT) & 1).toBe(0);
    },
  );
});
