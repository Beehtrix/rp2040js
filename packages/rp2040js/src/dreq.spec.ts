import { describe, expect, it, vi } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import { DREQLines } from './dreq.js';
import { DREQChannel } from './peripherals/dma.js';
import { ResetBlock } from './reset-sequence.js';
import { RP2040 } from './rp2040.js';

describe('DREQLines', () => {
  const SPI0_TX = DREQChannel.DREQ_SPI0_TX;
  const SPI0_RX = DREQChannel.DREQ_SPI0_RX;

  it('처음에는 모든 레벨이 낮다', () => {
    const lines = new DREQLines(vi.fn(), vi.fn());
    expect(lines.isHigh(SPI0_TX)).toBe(false);
    expect(lines.isHigh(DREQChannel.DREQ_ADC)).toBe(false);
  });

  it('레벨이 낮음에서 높음으로 바뀔 때만 깨운다', () => {
    const wake = vi.fn();
    const lines = new DREQLines(wake, vi.fn());
    lines.set(SPI0_TX, true);
    expect(lines.isHigh(SPI0_TX)).toBe(true);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledWith(SPI0_TX);
    lines.set(SPI0_TX, true);
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it('레벨을 내리면 깨우지 않고 낮은 값을 남긴다', () => {
    const wake = vi.fn();
    const lines = new DREQLines(wake, vi.fn());
    lines.set(SPI0_TX, true);
    wake.mockClear();
    lines.set(SPI0_TX, false);
    expect(lines.isHigh(SPI0_TX)).toBe(false);
    expect(wake).not.toHaveBeenCalled();
  });

  it('한 채널의 레벨이 다른 채널에 영향을 주지 않는다', () => {
    const lines = new DREQLines(vi.fn(), vi.fn());
    lines.set(SPI0_TX, true);
    expect(lines.isHigh(SPI0_RX)).toBe(false);
  });

  it('펄스는 펄스 처리기를 한 번 부르고 레벨을 남기지 않으며 레벨 깨우기는 부르지 않는다', () => {
    const wake = vi.fn();
    const pulse = vi.fn();
    const lines = new DREQLines(wake, pulse);
    lines.pulse(DREQChannel.DREQ_PWM_WRAP0);
    expect(pulse).toHaveBeenCalledTimes(1);
    expect(pulse).toHaveBeenCalledWith(DREQChannel.DREQ_PWM_WRAP0);
    expect(wake).not.toHaveBeenCalled();
    expect(lines.isHigh(DREQChannel.DREQ_PWM_WRAP0)).toBe(false);
  });

  it('펄스를 연달아 내면 펄스마다 처리기를 부른다', () => {
    const pulse = vi.fn();
    const lines = new DREQLines(vi.fn(), pulse);
    lines.pulse(DREQChannel.DREQ_PWM_WRAP0);
    lines.pulse(DREQChannel.DREQ_PWM_WRAP0);
    expect(pulse).toHaveBeenCalledTimes(2);
  });

  it('reset()은 모든 레벨을 내리고 깨우지 않는다', () => {
    const wake = vi.fn();
    const lines = new DREQLines(wake, vi.fn());
    lines.set(SPI0_TX, true);
    lines.set(DREQChannel.DREQ_ADC, true);
    wake.mockClear();
    lines.reset();
    expect(lines.isHigh(SPI0_TX)).toBe(false);
    expect(lines.isHigh(DREQChannel.DREQ_ADC)).toBe(false);
    expect(wake).not.toHaveBeenCalled();
  });
});

describe('RP2040.dreq와 DMA 채널', () => {
  const DMA_CH0_READ_ADDR = 0x50000000;
  const DMA_CH0_WRITE_ADDR = 0x50000004;
  const DMA_CH0_TRANS_COUNT = 0x50000008;
  const DMA_CH0_CTRL_TRIG = 0x5000000c;
  const DMA_EN = 1 << 0;
  const DMA_DATA_SIZE_WORD = 2 << 2;
  const DMA_INCR_READ = 1 << 4;
  const DMA_INCR_WRITE = 1 << 5;
  const DMA_TREQ_SHIFT = 15;
  const SRC = 0x20001000;
  const DST = 0x20002000;
  const TREQ = DREQChannel.DREQ_SPI0_TX;

  // 채널 0이 DREQ_SPI0_TX를 기다리며 워드 4개를 복사하도록 설정한다.
  function setup(enable = true) {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    for (let i = 0; i < 4; i++) {
      rp2040.writeUint32(SRC + i * 4, i + 1);
    }
    rp2040.writeUint32(DMA_CH0_READ_ADDR, SRC);
    rp2040.writeUint32(DMA_CH0_WRITE_ADDR, DST);
    rp2040.writeUint32(DMA_CH0_TRANS_COUNT, 4);
    if (enable) {
      startChannel(rp2040);
    }
    return { clock, rp2040 };
  }
  function startChannel(rp2040: RP2040) {
    rp2040.writeUint32(
      DMA_CH0_CTRL_TRIG,
      DMA_EN | DMA_DATA_SIZE_WORD | DMA_INCR_READ | DMA_INCR_WRITE | (TREQ << DMA_TREQ_SHIFT),
    );
  }
  const copied = (rp2040: RP2040) =>
    [0, 1, 2, 3].map((i) => rp2040.readUint32(DST + i * 4)).filter((v) => v !== 0).length;

  it('레벨이 낮으면 TREQ를 기다리는 채널이 전송하지 않는다', () => {
    const { clock, rp2040 } = setup();
    clock.tick(10000);
    expect(copied(rp2040)).toBe(0);
  });

  it('레벨이 높아지면 기다리던 채널이 전송하고 레벨이 높은 동안 끝까지 전송한다', () => {
    const { clock, rp2040 } = setup();
    rp2040.dreq.set(TREQ, true);
    clock.tick(10000);
    expect(copied(rp2040)).toBe(4);
  });

  it('레벨이 이미 높을 때 채널을 시작하면 바로 전송한다', () => {
    const { clock, rp2040 } = setup(false);
    rp2040.dreq.set(TREQ, true);
    startChannel(rp2040);
    clock.tick(10000);
    expect(copied(rp2040)).toBe(4);
  });

  it('펄스는 기다리는 채널이 한 번만 전송하게 한다', () => {
    const { clock, rp2040 } = setup();
    rp2040.dreq.pulse(TREQ);
    clock.tick(10000);
    expect(copied(rp2040)).toBe(1);
  });

  it('TREQ_SEL이 그 신호를 고르지 않은 채널에는 펄스가 쌓이지 않는다', () => {
    const { clock, rp2040 } = setup(false);
    rp2040.dreq.pulse(TREQ);
    startChannel(rp2040);
    clock.tick(10000);
    expect(copied(rp2040)).toBe(0);
  });

  it('DMA 블록 리셋은 다른 주변장치가 낸 레벨을 지우지 않는다', () => {
    const { rp2040 } = setup(false);
    rp2040.dreq.set(DREQChannel.DREQ_ADC, true);
    rp2040.resetSequence.resetBlocks(1 << ResetBlock.DMA);
    expect(rp2040.dreq.isHigh(DREQChannel.DREQ_ADC)).toBe(true);
  });

  it('칩 리셋은 모든 레벨을 내린다', () => {
    const { rp2040 } = setup(false);
    rp2040.dreq.set(DREQChannel.DREQ_PWM_WRAP0, true);
    rp2040.reset();
    expect(rp2040.dreq.isHigh(DREQChannel.DREQ_PWM_WRAP0)).toBe(false);
  });
});
