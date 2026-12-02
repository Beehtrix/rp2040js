// DMA 페이싱 타이머(데이터시트 §2.5.5.1, 표 145)를 `RP2040`의 버스 경계에서 확인한다.
// 타이머 4개는 칩 전체에 하나씩이다. 위상은 TIMERn을 쓴 순간에 시작해 계속 흐른다.
// clk_sys 125 MHz에서 1주기는 8 ns다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { ResetBlock } from '../reset-sequence.js';
import { RP2040 } from '../rp2040.js';
import { bit } from '../utils/bit.js';

const DMA_BASE = 0x50000000;
const CLK_SYS_DIV = 0x40008040; // INT 필드를 키우면 clk_sys가 내려간다
const CLK_SYS_CTRL = 0x4000803c;
const CLK_SYS_CTRL_AUX_XOSC = (3 << 5) | 1; // AUXSRC=xosc_clksrc, SRC=clksrc_clk_sys_aux
const XOSC_CTRL = 0x40024000;
const XOSC_ENABLE_1_15MHZ = 0xfabaa0; // ENABLE=0xfab, FREQ_RANGE=1_15MHZ
const TIMER = (n: number) => DMA_BASE + 0x420 + n * 4;
const EN = bit(0);
const INCR_READ = bit(4);
const INCR_WRITE = bit(5);
const BUSY = bit(24);
const DATA_SIZE_WORD = 2 << 2;
const TREQ_SEL_SHIFT = 15;
const TREQ_TIMER0 = 0x3b;

const READ_ADDR = 0x00;
const WRITE_ADDR = 0x04;
const TRANS_COUNT = 0x08;
const CTRL_TRIG = 0x0c;
const AL1_CTRL = 0x10;

const SRC = 0x20001000;
const DST = 0x20002000;
const CYCLE = 8; // ns

const reg = (channel: number, offset: number) => DMA_BASE + channel * 0x40 + offset;
const ctrlFor = (treq: number, extra = 0) =>
  EN | DATA_SIZE_WORD | INCR_READ | INCR_WRITE | (treq << TREQ_SEL_SHIFT) | extra;
const timerValue = (x: number, y: number) => ((x << 16) | y) >>> 0;

function setup() {
  const clock = new MockClock();
  const cpu = new RP2040(clock);
  return { clock, cpu };
}

function start(cpu: RP2040, channel: number, timer: number, count = 100, trigger = true) {
  cpu.writeUint32(reg(channel, READ_ADDR), SRC);
  cpu.writeUint32(reg(channel, WRITE_ADDR), DST + channel * 0x1000);
  cpu.writeUint32(reg(channel, TRANS_COUNT), count);
  cpu.writeUint32(reg(channel, trigger ? CTRL_TRIG : AL1_CTRL), ctrlFor(TREQ_TIMER0 + timer));
}

const done = (cpu: RP2040, channel: number, total = 100) =>
  total - cpu.readUint32(reg(channel, TRANS_COUNT));

describe('DMA 페이싱: 누산기', () => {
  // (2,3)은 주기 2, 3, 5, 6, 8에서 TREQ를 낸다. 평균 간격 1.5주기를 반올림하지 않는다.
  it('X/Y가 정수 간격이 아니어도 TREQ 수가 정확히 floor(주기 × X / Y)이다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(2, 3));
    start(cpu, 0, 0);
    clock.tick(30 * CYCLE);
    expect(done(cpu, 0)).toBe(20);
    clock.tick(1 * CYCLE);
    expect(done(cpu, 0)).toBe(20);
    clock.tick(1 * CYCLE);
    expect(done(cpu, 0)).toBe(21);
  });

  it('TREQ는 주기 2에서 처음 나온다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(2, 3));
    start(cpu, 0, 0);
    clock.tick(1.9 * CYCLE);
    expect(done(cpu, 0)).toBe(0);
    clock.tick(0.2 * CYCLE);
    expect(done(cpu, 0)).toBe(1);
  });

  it('X가 Y 이상이면 매 주기 한 번만 전송한다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(5, 2));
    start(cpu, 0, 0);
    clock.tick(10 * CYCLE + 1);
    expect(done(cpu, 0)).toBe(10);
  });

  it('X=0 또는 Y=0이면 전송하지 않는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(0, 5));
    cpu.writeUint32(TIMER(1), timerValue(5, 0));
    start(cpu, 0, 0);
    start(cpu, 1, 1);
    clock.tick(1000 * CYCLE);
    expect(done(cpu, 0)).toBe(0);
    expect(done(cpu, 1)).toBe(0);
  });

  it('TIMER 레지스터는 쓴 값을 그대로 읽힌다', () => {
    const { cpu } = setup();
    cpu.writeUint32(TIMER(2), timerValue(7, 900));
    expect(cpu.readUint32(TIMER(2))).toBe(timerValue(7, 900));
  });
});

describe('DMA 페이싱: 위상과 공유', () => {
  it('위상은 TIMERn을 쓴 순간에 시작하고 채널 트리거 때 다시 시작하지 않는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 10)); // TREQ는 80 ns마다
    clock.tick(30);
    start(cpu, 0, 0, 100, true); // t=30에 트리거. 첫 TREQ는 80 ns(트리거 + 50)
    clock.tick(49);
    expect(done(cpu, 0)).toBe(0);
    clock.tick(2);
    expect(done(cpu, 0)).toBe(1);
    clock.tick(80);
    expect(done(cpu, 0)).toBe(2);
  });

  it('같은 타이머를 고른 채널은 같은 시각의 TREQ를 본다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 10));
    start(cpu, 0, 0);
    clock.tick(30); // 채널 1은 채널 0보다 30 ns 늦게 트리거한다
    start(cpu, 1, 0);
    clock.tick(51); // t=81: 두 채널 모두 80 ns TREQ에서 한 번씩
    expect(done(cpu, 0)).toBe(1);
    expect(done(cpu, 1)).toBe(1);
    clock.tick(78); // t=159
    expect(done(cpu, 0)).toBe(1);
    expect(done(cpu, 1)).toBe(1);
    clock.tick(3); // t=162: 160 ns TREQ
    expect(done(cpu, 0)).toBe(2);
    expect(done(cpu, 1)).toBe(2);
  });

  it('다른 타이머를 고른 채널은 서로 영향을 주지 않는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 10));
    cpu.writeUint32(TIMER(3), timerValue(1, 20));
    start(cpu, 0, 0);
    start(cpu, 1, 3);
    clock.tick(161);
    expect(done(cpu, 0)).toBe(2);
    expect(done(cpu, 1)).toBe(1);
  });

  it('한 TREQ 시각에 한 번만 전송하고 소비하지 않은 TREQ는 쌓이지 않는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 10));
    start(cpu, 0, 0, 100, false); // CTRL만 쓰고 트리거하지 않는다
    clock.tick(1000); // TREQ가 12번 지나간다
    cpu.writeUint32(reg(0, CTRL_TRIG), ctrlFor(TREQ_TIMER0));
    clock.tick(1);
    expect(done(cpu, 0)).toBe(0);
    clock.tick(80);
    expect(done(cpu, 0)).toBe(1);
  });

  it('TIMERn을 쓰기 전에 시작한 채널은 TREQ가 없어 기다린다', () => {
    const { clock, cpu } = setup();
    start(cpu, 0, 0);
    clock.tick(1000);
    expect(done(cpu, 0)).toBe(0);
    expect(cpu.readUint32(reg(0, AL1_CTRL)) & BUSY).toBe(BUSY);
  });
});

describe('DMA 페이싱: TIMERn 쓰기', () => {
  it('TIMERn을 쓰면 위상을 새로 시작하고 걸려 있던 알람을 새 간격으로 다시 건다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 100)); // 800 ns마다
    start(cpu, 0, 0);
    clock.tick(100);
    cpu.writeUint32(TIMER(0), timerValue(1, 10)); // 새 위상: t=100부터 80 ns마다
    clock.tick(79);
    expect(done(cpu, 0)).toBe(0);
    clock.tick(2); // t=181
    expect(done(cpu, 0)).toBe(1);
  });

  it('간격이 없어 기다리던 채널이 TIMERn 쓰기로 깨어난다', () => {
    const { clock, cpu } = setup();
    start(cpu, 0, 1);
    clock.tick(1000);
    expect(done(cpu, 0)).toBe(0);
    cpu.writeUint32(TIMER(1), timerValue(1, 2));
    clock.tick(17);
    expect(done(cpu, 0)).toBe(1);
  });

  it('X=0으로 바꾸면 걸려 있던 알람을 취소한다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 100));
    start(cpu, 0, 0);
    clock.tick(100);
    cpu.writeUint32(TIMER(0), timerValue(0, 100));
    clock.tick(5000);
    expect(done(cpu, 0)).toBe(0);
  });

  it('같은 타이머를 쓰는 대기 채널 모두의 알람을 다시 건다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(2), timerValue(1, 100));
    start(cpu, 0, 2);
    start(cpu, 1, 2);
    clock.tick(50);
    cpu.writeUint32(TIMER(2), timerValue(1, 4));
    clock.tick(33);
    expect(done(cpu, 0)).toBe(1);
    expect(done(cpu, 1)).toBe(1);
  });

  it('다른 타이머를 쓰는 채널의 알람은 건드리지 않는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 10));
    start(cpu, 0, 0);
    clock.tick(50);
    cpu.writeUint32(TIMER(1), timerValue(1, 1));
    clock.tick(31);
    expect(done(cpu, 0)).toBe(1);
  });

  it('TIMERn을 쓰는 순간 TREQ 시각에 닿아 있어도 새 위상은 그 순간부터다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 10));
    start(cpu, 0, 0);
    clock.tick(80);
    expect(done(cpu, 0)).toBe(1);
    cpu.writeUint32(TIMER(0), timerValue(1, 10));
    clock.tick(79);
    expect(done(cpu, 0)).toBe(1);
    clock.tick(2);
    expect(done(cpu, 0)).toBe(2);
  });
});

describe('DMA 페이싱: 클록 주파수와 리셋', () => {
  it('clk_sys가 바뀌어도 이미 걸린 알람은 그대로 두고 다음 TREQ부터 새 주파수로 계산한다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 10)); // 125 MHz에서 80 ns
    start(cpu, 0, 0);
    cpu.writeUint32(CLK_SYS_DIV, 2 << 8); // clk_sys가 125 MHz에서 내려간다
    const cycle = 1e9 / cpu.clocks.frequency('sys');
    expect(cycle).toBeGreaterThan(CYCLE);
    clock.tick(79);
    expect(done(cpu, 0)).toBe(0);
    clock.tick(2);
    expect(done(cpu, 0)).toBe(1); // 걸려 있던 80 ns 알람은 그대로
    // 다음은 t=80에서 새 주기로 위상을 다시 시작해 10주기 뒤다.
    const next = 80 + 10 * cycle;
    clock.tick(next - 81 - 1);
    expect(done(cpu, 0)).toBe(1);
    clock.tick(2);
    expect(done(cpu, 0)).toBe(2);
  });

  // 12 MHz XOSC로 clk_sys를 돌리면 주기가 83.33… ns라 시각에 반올림 오차가 낀다.
  // 가상 시간 약 83분 뒤에 TIMERn을 쓰면 그 오차가 경계 허용 오차보다 커진다.
  it('가상 시간이 오래 흐른 뒤 TIMERn을 써도 TREQ마다 한 번만 전송한다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(XOSC_CTRL, XOSC_ENABLE_1_15MHZ);
    cpu.writeUint32(CLK_SYS_CTRL, CLK_SYS_CTRL_AUX_XOSC);
    const cycle = 1e9 / cpu.clocks.frequency('sys');
    expect(cycle).toBeCloseTo(1e9 / 12e6);
    clock.tick(5e12);
    cpu.writeUint32(TIMER(0), timerValue(1, 1));
    start(cpu, 0, 0, 50);
    clock.tick(3.5 * cycle);
    expect(done(cpu, 0, 50)).toBe(3);
  });

  it('칩 리셋은 TIMER 값과 진행 중인 페이싱을 지운다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 10));
    start(cpu, 0, 0);
    cpu.reset();
    expect(cpu.readUint32(TIMER(0))).toBe(0);
    clock.tick(1000);
    expect(done(cpu, 0, 0)).toBe(0);
  });

  it('DMA 블록 리셋 뒤에는 TIMER가 0이라 새로 시작한 채널이 TREQ를 기다린다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(TIMER(0), timerValue(1, 2));
    cpu.resetSequence.resetBlocks(1 << ResetBlock.DMA);
    start(cpu, 0, 0);
    clock.tick(1000);
    expect(done(cpu, 0)).toBe(0);
  });
});
