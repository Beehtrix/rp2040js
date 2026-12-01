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
const CS_READY = 1 << 8;
const CS_ERR_STICKY = 1 << 10;
const CS_AINSEL_SHIFT = 12;
const CS_RROBIN_SHIFT = 16;

const FCS_EN = 1 << 0;
const FCS_FULL = 1 << 9;
const FCS_UNDER = 1 << 10;
const FCS_OVER = 1 << 11;
const FCS_LEVEL_SHIFT = 16;

/** 기본 clk_adc 48 MHz에서 변환 1회의 소요 시간(µs). 96 clk_adc 주기다. */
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

describe('RPADC: clk_adc와 변환 시간', () => {
  // 데이터시트 §4.9.2.1: 변환 한 번은 96 clk_adc 주기다. 48 MHz에서 2 µs, 12 MHz에서 8 µs다.
  const adcXosc = (rp2040: RP2040) => rp2040.writeUint32(CLK_ADC_CTRL, CLK_ADC_XOSC);
  it.each([
    { state: '기본값 48 MHz', setup: () => {}, us: 2 },
    { state: 'XOSC 12 MHz', setup: adcXosc, us: 8 },
  ])('단일 변환은 $us µs 뒤 READY가 켜진다(clk_adc $state)', ({ setup, us }) => {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    setup(rp2040);
    expect(rp2040.adc.sampleTime).toBe(us);
    rp2040.writeUint32(CS, CS_START_ONE | CS_EN);
    clock.advance(us - 0.01);
    expect(rp2040.readUint32(CS) & CS_READY).toBeFalsy();
    clock.advance(0.02);
    expect(rp2040.readUint32(CS) & CS_READY).toBeTruthy();
  });

  it('변환 중에 clk_adc가 바뀌면 진행 중인 변환은 이전 시간을 쓰고 다음 변환부터 새 시간을 쓴다', () => {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    rp2040.writeUint32(CS, CS_START_ONE | CS_EN);
    clock.advance(1);
    adcXosc(rp2040);
    clock.advance(1.01);
    expect(rp2040.readUint32(CS) & CS_READY).toBeTruthy();
    rp2040.writeUint32(CS, CS_START_ONE | CS_EN);
    clock.advance(7.99);
    expect(rp2040.readUint32(CS) & CS_READY).toBeFalsy();
    clock.advance(0.02);
    expect(rp2040.readUint32(CS) & CS_READY).toBeTruthy();
  });
});

describe('RPADC: clk_adc와 다중 변환 간격', () => {
  // 데이터시트 §4.9.2.2: DIV를 쓰면 1 + INT + FRAC/256 clk_adc 주기마다 트리거가 온다.
  // 변환(96주기) 중에 온 트리거는 무시하므로 간격은 ceil(96 / divider) × divider 주기다.
  const adcXosc = (rp2040: RP2040) => rp2040.writeUint32(CLK_ADC_CTRL, CLK_ADC_XOSC);
  it.each([
    { state: '기본값 48 MHz', setup: () => {}, int: 959, periodUs: 20, period: '20' },
    { state: 'XOSC 12 MHz', setup: adcXosc, int: 959, periodUs: 80, period: '80' },
    // 이슈 #5의 세 경우
    { state: 'XOSC 12 MHz(트리거 2번째마다)', setup: adcXosc, int: 59, periodUs: 10, period: '10' },
    {
      state: '기본값 48 MHz(트리거 2번째마다)',
      setup: () => {},
      int: 59,
      periodUs: 2.5,
      period: '2.5',
    },
    {
      state: '기본값 48 MHz(트리거 2번째마다)',
      setup: () => {},
      int: 47,
      periodUs: 2,
      period: '2',
    },
    // divider 96은 매 트리거를 받는 가장 작은 값, 95는 트리거 하나를 건너뛰는 첫 값이다.
    // 변환이 끝나는 96주기째 트리거를 받는다는 가정에 따른 값이다. 데이터시트에 경계 규칙이 없다.
    { state: 'XOSC 12 MHz(매 트리거)', setup: adcXosc, int: 95, periodUs: 8, period: '8' },
    {
      state: 'XOSC 12 MHz(트리거 2번째마다)',
      setup: adcXosc,
      int: 94,
      periodUs: 190 / 12,
      period: '190/12',
    },
    // INT 0은 하드웨어의 DIV = 0(연속 변환)을 대표한다. 96주기마다 변환한다.
    { state: 'XOSC 12 MHz(연속 변환)', setup: adcXosc, int: 0, periodUs: 8, period: '8' },
    // FRAC은 평균 divider로 계산한다. 960.5주기다.
    {
      state: '기본값 48 MHz(FRAC 128)',
      setup: () => {},
      int: 959,
      frac: 128,
      periodUs: 960.5 / 48,
      period: '960.5/48',
    },
  ])(
    'clk_adc $state, DIV INT $int → $period µs마다 변환을 시작한다',
    ({ setup, int, frac = 0, periodUs }) => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      setup(rp2040);
      const starts: number[] = [];
      const onADCRead = rp2040.adc.onADCRead;
      rp2040.adc.onADCRead = (channel) => {
        starts.push(clock.micros);
        onADCRead(channel);
      };
      rp2040.writeUint32(DIV, (int << 8) | frac);
      rp2040.writeUint32(CS, CS_START_MANY | CS_EN);
      // 190/12 µs처럼 나누어떨어지지 않는 간격이 있어 근삿값으로 비교한다.
      const near = (us: number) => expect.closeTo(us, 6);
      clock.advance(periodUs * 2 - 0.01);
      expect(starts).toEqual([0, near(periodUs)]);
      clock.advance(0.02);
      expect(starts).toEqual([0, near(periodUs), near(periodUs * 2)]);
    },
  );
});

describe('RPADC: 다중 변환 알람과 진행 중 변환', () => {
  // 데이터시트 §4.9.2.2: 변환 중에 온 트리거는 무시한다.
  // 기본 clk_adc 48 MHz·DIV INT 959는 20 µs 간격이다. 첫 변환이 2 µs에 끝나면 다음 시작 알람은 20 µs다.
  function startMultiShot() {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    const starts: number[] = [];
    const onADCRead = rp2040.adc.onADCRead;
    rp2040.adc.onADCRead = (channel) => {
      starts.push(clock.micros);
      onADCRead(channel);
    };
    rp2040.writeUint32(DIV, 959 << 8);
    rp2040.writeUint32(CS, CS_START_MANY | CS_EN);
    return { clock, rp2040, starts };
  }

  it.each([
    {
      // 이슈 #7의 재현 경로. START_MANY를 끌 때 20 µs 알람이 취소되는지 본다.
      state: 'START_MANY를 껐다가 켜서',
      restart: (rp2040: RP2040, clock: MockClock) => {
        clock.advance(5);
        rp2040.writeUint32(CS, CS_EN);
        clock.advance(14);
        rp2040.writeUint32(CS, CS_START_MANY | CS_EN);
      },
    },
    {
      // 20 µs 알람이 변환 중에 발화해도 무시하는지 본다. START_MANY가 켜진 채로 CS를 다시 쓰면
      // 지금 구현은 바로 변환을 시작한다. 하드웨어의 START_MANY는 레벨 비트라 이 쓰기로 시작하지 않는다.
      state: 'START_MANY가 켜진 채로 CS를 다시 써서',
      restart: (rp2040: RP2040, clock: MockClock) => {
        clock.advance(19);
        rp2040.writeUint32(CS, CS_START_MANY | CS_EN);
      },
    },
  ])(
    '$state 19 µs에 시작한 변환은 20 µs 알람에 다시 시작되지 않고 39 µs에 다음 변환을 시작한다',
    ({ restart }) => {
      const { clock, rp2040, starts } = startMultiShot();
      restart(rp2040, clock);
      clock.advance(1.99); // 20.99 µs
      expect(starts).toEqual([0, 19]);
      expect(rp2040.readUint32(CS) & CS_READY).toBeFalsy();
      clock.advance(0.02); // 21.01 µs: 19 µs에 시작한 변환이 2 µs 뒤 끝났다
      expect(rp2040.readUint32(CS) & CS_READY).toBeTruthy();
      clock.advance(18);
      expect(starts).toEqual([0, 19, expect.closeTo(39, 6)]);
    },
  );

  it('START_MANY를 끄면 예약된 알람이 무효가 되어 EN 없이 다시 켜도 변환을 시작하지 않는다', () => {
    const { clock, rp2040, starts } = startMultiShot();
    clock.advance(5);
    rp2040.writeUint32(CS, CS_EN);
    clock.advance(5);
    rp2040.writeUint32(CS, CS_START_MANY);
    clock.advance(20);
    expect(starts).toEqual([0]);
  });
});
