import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const ADC_BASE = 0x4004c000;
const CS = ADC_BASE + 0x00;
const FCS = ADC_BASE + 0x08;
const FIFO = ADC_BASE + 0x0c;
const DIV = ADC_BASE + 0x10;

const CLOCKS_BASE = 0x40008000;
const CLK_ADC_CTRL = CLOCKS_BASE + 0x60;
/** CLK_ADC_CTRL.ENABLE | AUXSRC = xosc_clksrc: clk_adc = XOSC 12 MHz */
const CLK_ADC_XOSC = (1 << 11) | (0x3 << 5);

const CS_EN = 1 << 0;
const CS_START_ONE = 1 << 2;
const CS_START_MANY = 1 << 3;
const CS_ERR_STICKY = 1 << 10;
const CS_AINSEL_SHIFT = 12;
const CS_RROBIN_SHIFT = 16;

const FCS_EN = 1 << 0;
const FCS_FULL = 1 << 9;
const FCS_UNDER = 1 << 10;
const FCS_OVER = 1 << 11;
const FCS_LEVEL_SHIFT = 16;

/** 변환 1회의 소요 시간(µs). RPADC.sampleTime과 같다. */
const SAMPLE_US = 2;

function fifoLevel(rp2040: RP2040) {
  return (rp2040.readUint32(FCS) >>> FCS_LEVEL_SHIFT) & 0xf;
}

describe('RPADC', () => {
  it('라운드로빈은 RROBIN에 켜진 채널을 차례로 변환한다', () => {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    const channels: number[] = [];
    const onADCRead = rp2040.adc.onADCRead;
    rp2040.adc.onADCRead = (channel) => {
      channels.push(channel);
      onADCRead(channel);
    };
    // AINSEL=1에서 시작해 채널 1, 2를 번갈아 변환한다
    rp2040.writeUint32(
      CS,
      (0b00110 << CS_RROBIN_SHIFT) | (1 << CS_AINSEL_SHIFT) | CS_START_MANY | CS_EN,
    );
    clock.advance(SAMPLE_US * 3);
    expect(channels.slice(0, 4)).toEqual([1, 2, 1, 2]);
  });

  it('FIFO는 8개 결과를 넘치지 않고 담는다', () => {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    rp2040.writeUint32(FCS, FCS_EN);
    for (let i = 0; i < 8; i++) {
      rp2040.writeUint32(CS, CS_START_ONE | CS_EN);
      clock.advance(SAMPLE_US);
    }
    const fcs = rp2040.readUint32(FCS);
    expect(fifoLevel(rp2040)).toEqual(8);
    expect(fcs & FCS_FULL).toBeTruthy();
    expect(fcs & FCS_OVER).toBeFalsy();
  });

  it('CS.ERR_STICKY에 1을 쓰면 그 비트가 지워진다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.adc.completeADCRead(0, true);
    expect(rp2040.readUint32(CS) & CS_ERR_STICKY).toBeTruthy();
    rp2040.writeUint32(CS, CS_ERR_STICKY);
    expect(rp2040.readUint32(CS) & CS_ERR_STICKY).toBeFalsy();
  });

  it('CS.ERR_STICKY 쓰기는 FCS.UNDER를 지우지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.readUint32(FIFO); // 빈 FIFO 읽기로 UNDER 설정
    expect(rp2040.readUint32(FCS) & FCS_UNDER).toBeTruthy();
    rp2040.writeUint32(CS, CS_ERR_STICKY);
    expect(rp2040.readUint32(FCS) & FCS_UNDER).toBeTruthy();
  });
});

describe('RPADC: clk_adc와 다중 변환 간격', () => {
  // DIV를 쓰면 변환 시작 간격이 1 + INT + FRAC/256 clk_adc 주기다. INT 959면 960주기다.
  // 간격의 하한은 변환 시간 sampleTime 2 µs다. 하드웨어의 96 clk_adc 주기를 모델링하지 않는다.
  // 그래서 INT 959를 뺀 12 MHz 행은 에뮬레이터 동작을 고정하며 하드웨어 값과 다르다.
  const adcXosc = (rp2040: RP2040) => rp2040.writeUint32(CLK_ADC_CTRL, CLK_ADC_XOSC);
  it.each([
    { state: '기본값 48 MHz', setup: () => {}, int: 959, periodUs: 20, period: '20' },
    { state: 'XOSC 12 MHz', setup: adcXosc, int: 959, periodUs: 80, period: '80' },
    { state: 'XOSC 12 MHz', setup: adcXosc, int: 59, periodUs: 5, period: '5' },
    // 12 MHz에서 2 µs는 24주기다. INT 23(24주기)이 하한에 닿는 마지막 값, INT 24(25주기)가 넘는 첫 값이다.
    {
      state: 'XOSC 12 MHz(변환 시간 2 µs가 하한)',
      setup: adcXosc,
      int: 23,
      periodUs: 2,
      period: '2',
    },
    {
      state: 'XOSC 12 MHz(하한보다 1주기 김)',
      setup: adcXosc,
      int: 24,
      periodUs: 25 / 12,
      period: '25/12',
    },
    // INT 0은 하드웨어의 DIV = 0(연속 변환) 설정을 대표한다. INT 23과 같은 분기지만 별도 계약이라 남긴다.
    {
      state: 'XOSC 12 MHz(변환 시간 2 µs가 하한)',
      setup: adcXosc,
      int: 0,
      periodUs: 2,
      period: '2',
    },
  ])(
    'clk_adc $state, DIV INT $int → $period µs마다 변환을 시작한다',
    ({ setup, int, periodUs }) => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      setup(rp2040);
      const starts: number[] = [];
      const onADCRead = rp2040.adc.onADCRead;
      rp2040.adc.onADCRead = (channel) => {
        starts.push(clock.micros);
        onADCRead(channel);
      };
      rp2040.writeUint32(DIV, int << 8);
      rp2040.writeUint32(CS, CS_START_MANY | CS_EN);
      // 25/12 µs처럼 나누어떨어지지 않는 간격이 있어 근삿값으로 비교한다.
      const near = (us: number) => expect.closeTo(us, 6);
      clock.advance(periodUs * 2 - 0.01);
      expect(starts).toEqual([0, near(periodUs)]);
      clock.advance(0.02);
      expect(starts).toEqual([0, near(periodUs), near(periodUs * 2)]);
    },
  );
});
