// RESETS 블록 리셋을 RP2040 버스로 확인한다. 근거: 데이터시트 §2.14, 표 203(RESET)·205(RESET_DONE).
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const RESETS_BASE = 0x4000c000;
const RESET = RESETS_BASE + 0x0;
const RESET_DONE = RESETS_BASE + 0x8;
// 원자적 별칭(§2.1.2). pico-sdk reset_block()은 SET, unreset_block()은 CLR로 쓴다.
const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLEAR = 0x3000;
const ALL_BLOCKS = 0x1ffffff;

const I2C0_IC_ENABLE = 0x4004406c;
const I2C0_IC_DATA_CMD = 0x40044010;
const I2C0_IC_TXFLR = 0x40044074;

describe('RPReset: RESET_DONE', () => {
  it('RESET_DONE은 RESET이 0인 블록만 1이다', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(rp2040.readUint32(RESET_DONE)).toBe(ALL_BLOCKS);
    rp2040.writeUint32(RESET, ALL_BLOCKS);
    expect(rp2040.readUint32(RESET_DONE)).toBe(0);
    rp2040.writeUint32(RESET | ATOMIC_CLEAR, 1 << 3); // I2C0만 리셋에서 푼다
    expect(rp2040.readUint32(RESET_DONE)).toBe(1 << 3);
  });

  it('RESET은 bit 24:0만 저장한다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(RESET, 0xffffffff);
    expect(rp2040.readUint32(RESET)).toBe(ALL_BLOCKS);
  });
});

// 표 203 비트 순서. 비트가 0에서 1로 바뀌면 그 블록 레지스터가 리셋값으로 돌아간다.
describe('RPReset: 블록 리셋', () => {
  it.each([
    { block: 'ADC', bit: 0, address: 0x4004c010, value: 0x1234, reset: 0 }, // DIV
    { block: 'BUSCTRL', bit: 1, address: 0x4003000c, value: 0x5, reset: 0x1f }, // PERFSEL0
    { block: 'DMA', bit: 2, address: 0x50000000, value: 0x20001000, reset: 0 }, // CH0_READ_ADDR
    { block: 'I2C0', bit: 3, address: 0x40044004, value: 0x42, reset: 0x55 }, // IC_TAR
    { block: 'I2C1', bit: 4, address: 0x40048004, value: 0x42, reset: 0x55 }, // IC_TAR
    { block: 'IO_BANK0', bit: 5, address: 0x40014004, value: 0x2, reset: 0x1f }, // GPIO0_CTRL
    { block: 'IO_QSPI', bit: 6, address: 0x4001800c, value: 0x300, reset: 0x1f }, // GPIO_QSPI_SS_CTRL(FUNCSEL 0x1f)
    { block: 'PADS_BANK0', bit: 8, address: 0x4001c000, value: 1, reset: 0 }, // VOLTAGE_SELECT
    { block: 'PADS_QSPI', bit: 9, address: 0x40020000, value: 1, reset: 0 }, // VOLTAGE_SELECT
    { block: 'PIO0', bit: 10, address: 0x502000c8, value: 0x20000, reset: 0x10000 }, // SM0_CLKDIV
    { block: 'PIO1', bit: 11, address: 0x503000c8, value: 0x20000, reset: 0x10000 }, // SM0_CLKDIV
    { block: 'PLL_SYS', bit: 12, address: 0x40028008, value: 100, reset: 0 }, // FBDIV_INT
    { block: 'PLL_USB', bit: 13, address: 0x4002c008, value: 100, reset: 0 }, // FBDIV_INT
    { block: 'PWM', bit: 14, address: 0x40050010, value: 0x100, reset: 0xffff }, // CH0_TOP
    { block: 'RTC', bit: 15, address: 0x4005c000, value: 0x100, reset: 0 }, // CLKDIV_M1
    { block: 'SPI0', bit: 16, address: 0x4003c000, value: 0x7, reset: 0 }, // SSPCR0
    { block: 'SPI1', bit: 17, address: 0x40040000, value: 0x7, reset: 0 }, // SSPCR0
    { block: 'SYSCFG', bit: 18, address: 0x40004000, value: 0x1, reset: 0 }, // PROC0_NMI_MASK
    { block: 'TIMER', bit: 21, address: 0x40054010, value: 0x1000, reset: 0 }, // ALARM0
    { block: 'UART0', bit: 22, address: 0x40034024, value: 0x10, reset: 0 }, // UARTIBRD
    { block: 'UART1', bit: 23, address: 0x40038024, value: 0x10, reset: 0 }, // UARTIBRD
    { block: 'USBCTRL', bit: 24, address: 0x50110000, value: 0x5, reset: 0 }, // ADDR_ENDP
  ])(
    '$block 비트를 켜면 그 블록 레지스터가 리셋값으로 돌아간다',
    ({ bit, address, value, reset }) => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(address, value);
      expect(rp2040.readUint32(address)).toBe(value);
      // 다른 블록을 모두 리셋해도 이 블록은 그대로다
      rp2040.writeUint32(RESET | ATOMIC_SET, ALL_BLOCKS & ~(1 << bit));
      expect(rp2040.readUint32(address)).toBe(value);
      rp2040.writeUint32(RESET | ATOMIC_SET, 1 << bit);
      expect(rp2040.readUint32(address)).toBe(reset);
      rp2040.writeUint32(RESET | ATOMIC_CLEAR, 1 << bit);
      expect(rp2040.readUint32(RESET_DONE) & (1 << bit)).toBe(1 << bit);
    },
  );

  it('1에서 0으로 풀 때는 블록을 리셋하지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(RESET | ATOMIC_SET, 1 << 3);
    rp2040.writeUint32(0x40044004, 0x42); // 리셋 중 쓰기는 모델에서 반영된다(가정)
    rp2040.writeUint32(RESET | ATOMIC_CLEAR, 1 << 3);
    expect(rp2040.readUint32(0x40044004)).toBe(0x42);
  });

  it('XOR 별칭으로 켜면 리셋하고 다시 XOR로 끄면 리셋하지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(0x40044004, 0x42);
    rp2040.writeUint32(RESET | ATOMIC_XOR, 1 << 3);
    expect(rp2040.readUint32(0x40044004)).toBe(0x55);
    rp2040.writeUint32(0x40044004, 0x42);
    rp2040.writeUint32(RESET | ATOMIC_XOR, 1 << 3);
    expect(rp2040.readUint32(0x40044004)).toBe(0x42);
    expect(rp2040.readUint32(RESET_DONE) & (1 << 3)).toBe(1 << 3);
  });

  it('이미 1인 비트를 다시 써도 블록을 다시 리셋하지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(RESET | ATOMIC_SET, 1 << 3);
    rp2040.writeUint32(0x40044004, 0x42); // 리셋 중 쓰기는 모델에서 반영된다(가정)
    rp2040.writeUint32(RESET | ATOMIC_SET, 1 << 3);
    expect(rp2040.readUint32(0x40044004)).toBe(0x42);
  });

  // 이슈 #59 재현: IC_ENABLE=1에서 I2C0 블록을 리셋하면 꺼지고 뒤에 쓴 IC_DATA_CMD는 버려진다
  it('I2C0 블록 리셋은 IC_ENABLE을 0으로 돌려 뒤에 쓴 IC_DATA_CMD를 버리게 한다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(I2C0_IC_ENABLE, 1);
    rp2040.writeUint32(RESET | ATOMIC_SET, 1 << 3);
    rp2040.writeUint32(RESET | ATOMIC_CLEAR, 1 << 3);
    expect(rp2040.readUint32(I2C0_IC_ENABLE)).toBe(0);
    rp2040.writeUint32(I2C0_IC_DATA_CMD, 0x11);
    expect(rp2040.readUint32(I2C0_IC_TXFLR)).toBe(0);
  });

  // IO_QSPI를 리셋하면 SS가 pull-up으로 high가 된다. flash는 CS가 올라가야 받던 WREN을 확정한다.
  it('IO_QSPI 블록 리셋은 SS를 올려 CS를 내린 채 받던 WREN을 확정한다', () => {
    const rp2040 = new RP2040(new MockClock());
    const SSI_BASE = 0x18000000;
    const IO_QSPI_SS_CTRL = 0x4001800c;
    const OUTOVER_LOW = 2 << 8;
    const OUTOVER_HIGH = 3 << 8;
    // bootrom처럼 8비트 프레임으로 SSI를 켜고 CS를 내린 채 바이트를 보낸다
    const send = (bytes: number[]) => {
      const response: number[] = [];
      for (const byte of bytes) {
        rp2040.writeUint32(SSI_BASE + 0x60, byte); // DR0
        rp2040.readUint32(SSI_BASE + 0x28); // SR
        response.push(rp2040.readUint32(SSI_BASE + 0x60));
      }
      return response;
    };
    rp2040.writeUint32(SSI_BASE + 0x08, 0); // SSIENR
    rp2040.writeUint32(SSI_BASE + 0x00, 7 << 16); // CTRLR0: 8비트
    rp2040.writeUint32(SSI_BASE + 0x08, 1);
    rp2040.writeUint32(IO_QSPI_SS_CTRL, OUTOVER_LOW);
    send([0x06]); // WREN
    rp2040.writeUint32(RESET | ATOMIC_SET, 1 << 6); // IO_QSPI
    expect(rp2040.ioQspi.ssPadHigh).toBe(true);
    rp2040.writeUint32(RESET | ATOMIC_CLEAR, 1 << 6);
    rp2040.writeUint32(IO_QSPI_SS_CTRL, OUTOVER_LOW);
    const status = send([0x05, 0])[1]; // RDSR1
    rp2040.writeUint32(IO_QSPI_SS_CTRL, OUTOVER_HIGH);
    expect(status & (1 << 1)).toBe(1 << 1); // WEL
  });
});
