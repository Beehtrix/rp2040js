import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const PWM_BASE = 0x40050000;
const CH0_CSR = PWM_BASE + 0x00;
const CH0_CTR = PWM_BASE + 0x08;
const CH0_TOP = PWM_BASE + 0x10;
const PWM_INTR = PWM_BASE + 0xa4;

const ATOMIC_SET = 0x2000;

/* CH0_CSR bits */
const CSR_PH_ADV = 1 << 7;
const CSR_PH_RET = 1 << 6;
const CSR_EN = 1 << 0;

describe('RPPWM', () => {
  describe('PH_ADV / PH_RET', () => {
    it('should advance the counter by 1 when setting the PH_ADV bit', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 10);
      // pwm_advance_count() sets the bit through the atomic set alias
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_ADV);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(11);
    });

    it('should retard the counter by 1 when setting the PH_RET bit', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 10);
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_RET);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(9);
    });

    it('should self-clear the PH_ADV and PH_RET bits', () => {
      // pwm_advance_count() polls the bit until it reads back as zero
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN | CSR_PH_ADV | CSR_PH_RET);
      expect(rp2040.readUint32(CH0_CSR) & (CSR_PH_ADV | CSR_PH_RET)).toEqual(0);
    });

    it('should wrap around to TOP when retarding the counter past zero', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 0);
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_RET);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(0xffff);
    });

    it('should not change the counter when the channel is not running', () => {
      // Both bits are documented as acting on a running counter
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CTR, 10);
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_ADV);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(10);
    });

    it('should apply the advance when EN and PH_ADV are set in the same write', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 10);
      rp2040.writeUint32(CH0_CSR, 0);
      rp2040.writeUint32(CH0_CSR, CSR_EN | CSR_PH_ADV);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(11);
    });

    it('should not advance the counter on the write that clears EN', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 10);
      rp2040.writeUint32(CH0_CSR, CSR_PH_ADV);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(10);
    });

    it('should bring the wrap interrupt forward by one cycle when advancing', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      rp2040.writeUint32(CH0_TOP, 999);
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 0);
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_ADV);
      // 1000 cycles at 125MHz is 8000ns, so the advance should pull the wrap in to 7992ns
      clock.tick(7991);
      expect(rp2040.readUint32(PWM_INTR) & 1).toEqual(0);
      clock.tick(1);
      expect(rp2040.readUint32(PWM_INTR) & 1).toEqual(1);
    });
  });

  describe('B 핀 입력', () => {
    const CH0_CSR_ADDR = PWM_BASE + 0x00;
    const CH1_CSR = PWM_BASE + 0x14;
    const CH1_DIV = PWM_BASE + 0x18;
    const CH1_CTR = PWM_BASE + 0x1c;
    const CSR_DIVMODE_RISING = 2 << 4;
    // IO_BANK0 GPIO3_CTRL. GPIO3은 채널 1의 B 핀이다.
    const GPIO3_CTRL = 0x40014000 + 3 * 8 + 4;
    const FUNCSEL_PWM = 4;
    // PADS_BANK0 GPIO3. 이 에뮬레이터의 pad 리셋값은 IE(비트 6)가 0이라 입력을 켜야 한다.
    const PADS_GPIO3 = 0x4001c000 + 0x04 + 3 * 4;
    const PAD_IE = 1 << 6;

    function setupRisingEdgeOnChannel1() {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(GPIO3_CTRL, FUNCSEL_PWM);
      rp2040.writeUint32(PADS_GPIO3, PAD_IE);
      rp2040.writeUint32(CH1_DIV, 1 << 4);
      rp2040.writeUint32(CH1_CSR, CSR_DIVMODE_RISING | CSR_EN);
      return rp2040;
    }

    it('상승 에지 모드에서 B 핀이 올라가면 카운터가 1 증가한다', () => {
      const rp2040 = setupRisingEdgeOnChannel1();
      rp2040.gpio[3].setInputValue(true);
      expect(rp2040.readUint32(CH1_CTR)).toEqual(1);
    });

    it('다른 채널의 B 핀이 출력이어도 입력 채널의 B 핀 에지를 센다', () => {
      const rp2040 = setupRisingEdgeOnChannel1();
      // 채널 0을 free-running으로 켜면 GPIO1·GPIO17이 출력 방향이 된다.
      rp2040.writeUint32(CH0_CSR_ADDR, CSR_EN);
      rp2040.gpio[3].setInputValue(true);
      expect(rp2040.readUint32(CH1_CTR)).toEqual(1);
    });
  });
});
