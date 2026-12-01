import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const PADS_BANK0_BASE = 0x4001c000;
const PADS_GPIO_FIRST = 0x04;
const SIO_GPIO_IN = 0xd0000004;

// 데이터시트 §2.19.6.3 표 346: IE=1, DRIVE=4 mA, PDE=1, SCHMITT=1.
const GPIO_PAD_RESET = 0x56;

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
});
