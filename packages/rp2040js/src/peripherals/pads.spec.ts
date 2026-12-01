import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const PADS_BANK0_BASE = 0x4001c000;
const PADS_GPIO_FIRST = 0x04;
const SIO_GPIO_IN = 0xd0000004;

// 데이터시트 §2.19.6.3 표 346: IE=1, DRIVE=4 mA, PDE=1, SCHMITT=1.
const GPIO_PAD_RESET = 0x56;

const PADS_QSPI_BASE = 0x40020000;

// 데이터시트 §2.19.6.4 표 351~356: 레지스터 순서는 SCLK, SD0~3, SS다.
const QSPI_PADS = [
  { offset: 0x04, name: 'SCLK', reset: 0x56 },
  { offset: 0x08, name: 'SD0', reset: 0x52 },
  { offset: 0x0c, name: 'SD1', reset: 0x52 },
  { offset: 0x10, name: 'SD2', reset: 0x52 },
  { offset: 0x14, name: 'SD3', reset: 0x52 },
  { offset: 0x18, name: 'SS', reset: 0x5a },
];

describe('RPPADS', () => {
  it('리셋 직후 GPIO0~29 pad 레지스터는 0x56이다', () => {
    const rp2040 = new RP2040(new MockClock());
    for (let i = 0; i < 30; i++) {
      expect(rp2040.readUint32(PADS_BANK0_BASE + PADS_GPIO_FIRST + i * 4)).toEqual(GPIO_PAD_RESET);
    }
  });

  it('리셋 직후 pad를 설정하지 않아도 GPIO 입력이 SIO GPIO_IN에 보인다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.gpio[5].setInputValue(true);
    expect(rp2040.readUint32(SIO_GPIO_IN) & (1 << 5)).toEqual(1 << 5);
  });

  it('리셋 직후 QSPI pad 레지스터는 데이터시트 리셋값이다', () => {
    const rp2040 = new RP2040(new MockClock());
    for (const { offset, reset } of QSPI_PADS) {
      expect(rp2040.readUint32(PADS_QSPI_BASE + offset)).toEqual(reset);
    }
  });

  it('QSPI pad 레지스터는 오프셋에 해당하는 핀에 연결된다', () => {
    const rp2040 = new RP2040(new MockClock());
    QSPI_PADS.forEach(({ offset, name }, i) => {
      // 레지스터마다 다른 값을 써서 다른 핀으로 새는지 구분한다.
      const value = 0x80 | i;
      rp2040.writeUint32(PADS_QSPI_BASE + offset, value);
      const pin = rp2040.qspi.find((p) => p.name === name);
      expect(pin?.padValue).toEqual(value);
      expect(rp2040.readUint32(PADS_QSPI_BASE + offset)).toEqual(value);
    });
  });
});
