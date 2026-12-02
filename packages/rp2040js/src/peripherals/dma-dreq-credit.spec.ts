// DREQ 신용 카운터(데이터시트 §2.5.3.2, 표 152 DBG_CTDREQ)를 `RP2040`의 버스 경계에서 확인한다.
// 펄스 신호(PWM wrap)만 센다. 신호는 `dreq.pulse()`로 직접 내거나 실제 PWM wrap으로 낸다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { ResetBlock } from '../reset-sequence.js';
import { RP2040 } from '../rp2040.js';
import { bit } from '../utils/bit.js';
import { DREQChannel } from './dma.js';

const DMA_BASE = 0x50000000;
const CHAN_ABORT = DMA_BASE + 0x444;
const EN = bit(0);
const INCR_READ = bit(4);
const INCR_WRITE = bit(5);
const BUSY = bit(24);
const DATA_SIZE_WORD = 2 << 2;
const TREQ_SEL_SHIFT = 15;

const READ_ADDR = 0x00;
const WRITE_ADDR = 0x04;
const TRANS_COUNT = 0x08;
const CTRL_TRIG = 0x0c;
const AL1_CTRL = 0x10;
const DBG_CTDREQ = 0x800;

const WRAP0 = DREQChannel.DREQ_PWM_WRAP0;
const WRAP1 = DREQChannel.DREQ_PWM_WRAP1;
const SRC = 0x20001000;
const DST = 0x20002000;

const reg = (channel: number, offset: number) => DMA_BASE + channel * 0x40 + offset;

const ctrlFor = (treq: number, extra = 0) =>
  EN | DATA_SIZE_WORD | INCR_READ | INCR_WRITE | (treq << TREQ_SEL_SHIFT) | extra;

function setup() {
  const clock = new MockClock();
  const cpu = new RP2040(clock);
  for (let i = 0; i < 8; i++) {
    cpu.writeUint32(SRC + i * 4, i + 1);
  }
  return { clock, cpu };
}

/** 채널을 TREQ로 설정한다. `trigger`이면 바로 시작하고, 아니면 CTRL만 쓴다. */
function configure(
  cpu: RP2040,
  channel: number,
  treq: number,
  { count = 4, trigger = true, extra = 0 } = {},
) {
  cpu.writeUint32(reg(channel, READ_ADDR), SRC);
  cpu.writeUint32(reg(channel, WRITE_ADDR), DST + channel * 0x100);
  cpu.writeUint32(reg(channel, TRANS_COUNT), count);
  cpu.writeUint32(reg(channel, trigger ? CTRL_TRIG : AL1_CTRL), ctrlFor(treq, extra));
}

const credit = (cpu: RP2040, channel = 0) => cpu.readUint32(reg(channel, DBG_CTDREQ));
const remaining = (cpu: RP2040, channel = 0) => cpu.readUint32(reg(channel, TRANS_COUNT));
const busy = (cpu: RP2040, channel = 0) => !!(cpu.readUint32(reg(channel, AL1_CTRL)) & BUSY);
const pulses = (cpu: RP2040, signal: DREQChannel, times: number) => {
  for (let i = 0; i < times; i++) {
    cpu.dreq.pulse(signal);
  }
};

describe('DREQ 신용: 쌓기', () => {
  it('리셋 직후 DBG_CTDREQ는 0이다', () => {
    const { cpu } = setup();
    expect(credit(cpu)).toBe(0);
  });

  it('TREQ_SEL이 그 펄스 신호를 고른 채널은 시작 전에도 펄스를 센다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 3);
    expect(credit(cpu)).toBe(3);
    expect(busy(cpu)).toBe(false);
  });

  it('EN이 꺼진 채널도 펄스를 센다', () => {
    const { cpu } = setup();
    cpu.writeUint32(reg(0, AL1_CTRL), ((WRAP0 << TREQ_SEL_SHIFT) | INCR_READ) >>> 0);
    pulses(cpu, WRAP0, 2);
    expect(credit(cpu)).toBe(2);
  });

  it('다른 신호를 고른 채널과 고르지 않은 채널에는 쌓이지 않는다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    configure(cpu, 1, WRAP1, { trigger: false });
    pulses(cpu, WRAP0, 2);
    expect(credit(cpu, 0)).toBe(2);
    expect(credit(cpu, 1)).toBe(0);
    expect(credit(cpu, 2)).toBe(0);
  });

  it('같은 신호를 고른 채널은 각자 센다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    configure(cpu, 1, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 2);
    expect(credit(cpu, 0)).toBe(2);
    expect(credit(cpu, 1)).toBe(2);
  });

  it('63에서 포화한다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 62);
    expect(credit(cpu)).toBe(62);
    pulses(cpu, WRAP0, 1);
    expect(credit(cpu)).toBe(63);
    pulses(cpu, WRAP0, 10);
    expect(credit(cpu)).toBe(63);
  });

  it('Permanent나 페이싱 타이머를 고른 채널에는 쌓이지 않는다', () => {
    const { cpu } = setup();
    configure(cpu, 0, 0x3f, { trigger: false });
    configure(cpu, 1, 0x3b, { trigger: false });
    pulses(cpu, WRAP0, 3);
    expect(credit(cpu, 0)).toBe(0);
    expect(credit(cpu, 1)).toBe(0);
  });

  it('레벨 신호는 세지 않는다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, DREQChannel.DREQ_SPI0_TX, { trigger: false });
    cpu.dreq.set(DREQChannel.DREQ_SPI0_TX, true);
    cpu.dreq.set(DREQChannel.DREQ_SPI0_TX, false);
    cpu.dreq.set(DREQChannel.DREQ_SPI0_TX, true);
    clock.advance(1);
    expect(credit(cpu)).toBe(0);
  });

  it('레벨 신호로 전송하는 중에도 DBG_CTDREQ는 0이다', () => {
    const { clock, cpu } = setup();
    cpu.dreq.set(DREQChannel.DREQ_SPI0_TX, true);
    configure(cpu, 0, DREQChannel.DREQ_SPI0_TX);
    clock.advance(1);
    expect(remaining(cpu)).toBe(0);
    expect(credit(cpu)).toBe(0);
  });

  it('실제 PWM wrap이 대기 채널 없이도 신용으로 남는다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    cpu.writeUint32(0x40050010, 9); // CH0_TOP: 10주기(125 MHz에서 80 ns)마다 wrap
    cpu.writeUint32(0x40050000, 1); // CH0_CSR.EN
    clock.tick(85);
    expect(credit(cpu)).toBe(1);
    clock.tick(80);
    expect(credit(cpu)).toBe(2);
  });
});

describe('DREQ 신용: 소비', () => {
  it('쌓인 신용만큼 전송하고 전송마다 1씩 줄어든다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 3);
    cpu.writeUint32(reg(0, CTRL_TRIG), ctrlFor(WRAP0));
    clock.advance(1);
    expect(remaining(cpu)).toBe(1);
    expect(credit(cpu)).toBe(0);
    expect(busy(cpu)).toBe(true);
    expect(cpu.readUint32(DST)).toBe(1);
    expect(cpu.readUint32(DST + 8)).toBe(3);
    expect(cpu.readUint32(DST + 12)).toBe(0);
  });

  it('신용이 0이면 다음 펄스를 기다렸다가 한 번 전송한다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0);
    clock.advance(1);
    expect(remaining(cpu)).toBe(4);
    cpu.dreq.pulse(WRAP0);
    clock.advance(1);
    expect(remaining(cpu)).toBe(3);
    clock.advance(1);
    expect(remaining(cpu)).toBe(3);
  });

  it('시작 전에 쌓은 신용이 있으면 트리거하자마자 전송한다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    cpu.dreq.pulse(WRAP0);
    cpu.writeUint32(reg(0, CTRL_TRIG), ctrlFor(WRAP0));
    clock.advance(0);
    expect(remaining(cpu)).toBe(3);
  });

  it('같은 시각에 펄스 둘이 오면 전송도 둘이다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0);
    pulses(cpu, WRAP0, 2);
    clock.advance(1);
    expect(remaining(cpu)).toBe(2);
    expect(credit(cpu)).toBe(0);
  });

  it('신용이 남은 채로 시퀀스가 끝나면 신용은 그대로 남는다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0, { count: 2, trigger: false });
    pulses(cpu, WRAP0, 5);
    cpu.writeUint32(reg(0, CTRL_TRIG), ctrlFor(WRAP0));
    clock.advance(1);
    expect(busy(cpu)).toBe(false);
    expect(credit(cpu)).toBe(3);
  });

  it('신용이 남아 있으면 다음 시퀀스가 그 신용으로 바로 시작한다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0, { count: 2, trigger: false });
    pulses(cpu, WRAP0, 3);
    cpu.writeUint32(reg(0, CTRL_TRIG), ctrlFor(WRAP0));
    clock.advance(1);
    cpu.writeUint32(reg(0, TRANS_COUNT), 2);
    cpu.writeUint32(reg(0, CTRL_TRIG), ctrlFor(WRAP0));
    clock.advance(1);
    expect(remaining(cpu)).toBe(1);
    expect(credit(cpu)).toBe(0);
  });

  it('EN을 끄면 전송을 멈추고 신용은 쌓인 채 남는다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 3);
    cpu.writeUint32(reg(0, CTRL_TRIG), ctrlFor(WRAP0));
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlFor(WRAP0) & ~EN);
    clock.advance(1);
    expect(remaining(cpu)).toBe(4);
    expect(credit(cpu)).toBe(3);
  });
});

describe('DREQ 신용: DBG_CTDREQ 쓰기와 지우기', () => {
  it('아무 값이나 쓰면 0으로 지운다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 5);
    cpu.writeUint32(reg(0, DBG_CTDREQ), 0x12345678);
    expect(credit(cpu)).toBe(0);
  });

  it('쓰기로 지우면 이미 걸린 전송 알람도 취소한다', () => {
    const { clock, cpu } = setup();
    configure(cpu, 0, WRAP0);
    cpu.dreq.pulse(WRAP0);
    cpu.writeUint32(reg(0, DBG_CTDREQ), 1);
    clock.advance(1);
    expect(remaining(cpu)).toBe(4);
    expect(busy(cpu)).toBe(true);
  });

  it('TREQ_SEL을 바꾸면 지운다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 3);
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlFor(WRAP1));
    expect(credit(cpu)).toBe(0);
  });

  it('TREQ_SEL을 그대로 두고 CTRL을 다시 쓰면 지우지 않는다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 3);
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlFor(WRAP0, bit(1)));
    expect(credit(cpu)).toBe(3);
  });

  it('CHAN_ABORT는 지우지 않는다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 3);
    cpu.writeUint32(CHAN_ABORT, 1);
    expect(credit(cpu)).toBe(3);
  });

  it('칩 리셋이 지운다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 3);
    cpu.reset();
    expect(credit(cpu)).toBe(0);
  });

  it('DMA 블록 리셋이 지운다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    pulses(cpu, WRAP0, 3);
    cpu.resetSequence.resetBlocks(1 << ResetBlock.DMA);
    expect(credit(cpu)).toBe(0);
  });

  it('리셋한 뒤에는 TREQ_SEL이 0이라 펄스가 쌓이지 않는다', () => {
    const { cpu } = setup();
    configure(cpu, 0, WRAP0, { trigger: false });
    cpu.reset();
    pulses(cpu, WRAP0, 3);
    expect(credit(cpu)).toBe(0);
  });
});

describe('DREQ 신용: 버스 오류와 함께', () => {
  it('오류로 실패한 전송도 신용을 하나 쓴다', () => {
    const { clock, cpu } = setup();
    cpu.logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
    cpu.writeUint32(reg(0, READ_ADDR), 0x30000000);
    cpu.writeUint32(reg(0, WRITE_ADDR), DST);
    cpu.writeUint32(reg(0, TRANS_COUNT), 4);
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlFor(WRAP0));
    pulses(cpu, WRAP0, 3);
    cpu.writeUint32(reg(0, CTRL_TRIG), ctrlFor(WRAP0));
    clock.advance(1);
    expect(busy(cpu)).toBe(false);
    expect(credit(cpu)).toBe(2);
  });
});
