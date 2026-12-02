// ClockResus의 상태 전이를 가상 시계(MockClock)와 가짜 주입 함수로 확인한다.
// 칩 모델 없이 `isStopped`·`refFrequency`·`onChange`만 가짜로 둔다. Vitest의 Node 환경에서 실행한다.
import { describe, expect, it } from 'vitest';
import { ClockResus } from './clock-resus.js';
import { MockClock } from './clock/mock-clock.js';

// CLK_SYS_RESUS_CTRL 필드(데이터시트 표 238): TIMEOUT[7:0], ENABLE[8], FRCE[12], CLEAR[16]
const ENABLE = 1 << 8;
const FRCE = 1 << 12;
const CLEAR = 1 << 16;
const CTRL_MASK = 0x111ff;

/**
 * 가짜 주입 함수와 기록을 만든다. clk_ref는 1 MHz라 주기가 1 µs이고 `MockClock.advance(n)`은 n주기다.
 * `changes`는 `onChange`를 부른 시점의 (resussed, forced)다.
 */
function setup({ stopped = false, refHz = 1_000_000 } = {}) {
  const clock = new MockClock();
  const state = { stopped, refHz, changes: [] as Array<[boolean, boolean]> };
  const resus: ClockResus = new ClockResus({
    clock,
    isStopped: () => state.stopped,
    refFrequency: () => state.refHz,
    onChange: () => state.changes.push([resus.resussed, resus.forced]),
  });
  return { clock, resus, state };
}

describe('ClockResus: 레지스터', () => {
  it('리셋 직후 RESUS_CTRL은 0xff이고 RESUSSED와 강제 플래그는 꺼져 있다', () => {
    const { resus } = setup();
    expect(resus.read()).toBe(0xff);
    expect(resus.resussed).toBe(false);
    expect(resus.forced).toBe(false);
  });

  it('TIMEOUT·ENABLE·FRCE·CLEAR만 저장하고 나머지 비트는 버린다', () => {
    const { resus } = setup();
    resus.write(0xffffffff);
    expect(resus.read()).toBe(CTRL_MASK);
    resus.write(0x5a);
    expect(resus.read()).toBe(0x5a);
  });
});

describe('ClockResus: 멈춤 감지와 발동', () => {
  it('멈춘 채 TIMEOUT 주기가 지나면 RESUSSED를 켜고 강제 플래그를 세우며 한 번 알린다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    resus.evaluate();
    clock.advance(5.9);
    expect(resus.resussed).toBe(false);
    clock.advance(0.1);
    expect(resus.resussed).toBe(true);
    expect(resus.forced).toBe(true);
    expect(state.changes).toEqual([[true, true]]);
  });

  it('윈도우는 clk_ref 주파수로 센다', () => {
    const { clock, resus } = setup({ stopped: true, refHz: 500_000 });
    resus.write(ENABLE | 6);
    clock.advance(11.9);
    expect(resus.resussed).toBe(false);
    clock.advance(0.1);
    expect(resus.resussed).toBe(true);
  });

  it('TIMEOUT이 0이면 바로(0 ns 뒤) 발동한다', () => {
    const { clock, resus } = setup({ stopped: true });
    resus.write(ENABLE | 0);
    expect(resus.resussed).toBe(false);
    clock.advance(0);
    expect(resus.resussed).toBe(true);
  });

  it('윈도우는 멈춤이 시작될 때 연다. ENABLE을 켠 시각이 아니다', () => {
    const { clock, resus, state } = setup();
    resus.write(ENABLE | 6);
    clock.advance(100);
    expect(resus.resussed).toBe(false);
    state.stopped = true;
    resus.evaluate();
    clock.advance(5.9);
    expect(resus.resussed).toBe(false);
    clock.advance(0.1);
    expect(resus.resussed).toBe(true);
  });

  it('윈도우가 열려 있는 동안 다시 판정해도 마감을 유지한다', () => {
    const { clock, resus } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(3);
    resus.evaluate();
    clock.advance(2.9);
    expect(resus.resussed).toBe(false);
    clock.advance(0.1);
    expect(resus.resussed).toBe(true);
  });

  it('윈도우 중 clk_ref 주파수가 바뀌어도 마감을 바꾸지 않는다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(2);
    state.refHz = 100_000;
    resus.evaluate();
    clock.advance(3.9);
    expect(resus.resussed).toBe(false);
    clock.advance(0.1);
    expect(resus.resussed).toBe(true);
  });

  it('소스가 살아나면 윈도우를 취소하고, 다시 멈추면 새로 센다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(5);
    state.stopped = false;
    resus.evaluate();
    expect(clock.hasAlarm).toBe(false);
    clock.advance(100);
    expect(resus.resussed).toBe(false);
    state.stopped = true;
    resus.evaluate();
    clock.advance(5.9);
    expect(resus.resussed).toBe(false);
    clock.advance(0.1);
    expect(resus.resussed).toBe(true);
  });

  it('소스가 잠깐 살아났다 다시 멈추면 윈도우를 새로 센다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(5);
    state.stopped = false;
    resus.evaluate();
    state.stopped = true;
    resus.evaluate();
    // 처음 윈도우의 마감(6 µs)이 지나도 발동하지 않는다. 새 마감은 11 µs다.
    clock.advance(5.9);
    expect(resus.resussed).toBe(false);
    clock.advance(5);
    expect(resus.resussed).toBe(true);
  });

  it('윈도우가 끝난 시각에 멈춤이 이미 풀렸으면 발동하지 않는다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    state.stopped = false;
    clock.advance(10);
    expect(resus.resussed).toBe(false);
    expect(resus.forced).toBe(false);
  });

  it('발동한 뒤 멈춤이 이어져도 다시 알리지 않는다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(6);
    resus.evaluate();
    expect(clock.hasAlarm).toBe(false);
    clock.advance(100);
    expect(state.changes).toEqual([[true, true]]);
  });

  it('발동한 뒤 소스가 살아나도 CLEAR 전에는 RESUSSED와 강제 플래그가 남는다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(6);
    state.stopped = false;
    resus.evaluate();
    expect(resus.resussed).toBe(true);
    expect(resus.forced).toBe(true);
  });

  it('ENABLE이 꺼져 있으면 멈춰도 발동하지 않는다', () => {
    const { clock, resus } = setup({ stopped: true });
    resus.write(6);
    resus.evaluate();
    clock.advance(100);
    expect(resus.resussed).toBe(false);
  });

  it('윈도우 중 ENABLE을 끄면 취소한다', () => {
    const { clock, resus } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(3);
    resus.write(6);
    expect(clock.hasAlarm).toBe(false);
    clock.advance(100);
    expect(resus.resussed).toBe(false);
  });

  it('RESUS_CTRL을 쓰면 윈도우를 지우고 그 시각부터 다시 센다', () => {
    const { clock, resus } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(4);
    resus.write(ENABLE | 6);
    clock.advance(5.9);
    expect(resus.resussed).toBe(false);
    clock.advance(0.1);
    expect(resus.resussed).toBe(true);
  });
});

describe('ClockResus: CLEAR와 ENABLE=0', () => {
  it('CLEAR를 쓰면 RESUSSED와 강제 플래그를 지우고 알린다. 쓴 값은 그대로 읽힌다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(6);
    state.stopped = false;
    state.changes.length = 0;
    resus.write(ENABLE | 6 | CLEAR);
    expect(resus.resussed).toBe(false);
    expect(resus.forced).toBe(false);
    expect(state.changes).toEqual([[false, false]]);
    expect(resus.read()).toBe(ENABLE | 6 | CLEAR);
  });

  it('CLEAR 없이 다시 쓰면 RESUSSED를 지우지 않는다', () => {
    const { clock, resus } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(6);
    resus.write(ENABLE | 6);
    expect(resus.resussed).toBe(true);
    expect(resus.forced).toBe(true);
  });

  it('CLEAR 뒤에도 소스가 멈춰 있으면 새 윈도우를 거쳐 다시 발동한다', () => {
    const { clock, resus } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(6);
    resus.write(ENABLE | 6 | CLEAR);
    expect(resus.resussed).toBe(false);
    clock.advance(5.9);
    expect(resus.resussed).toBe(false);
    clock.advance(0.1);
    expect(resus.resussed).toBe(true);
  });

  it('발동하지 않은 상태에서 CLEAR를 써도 알리지 않는다', () => {
    const { resus, state } = setup();
    resus.write(ENABLE | 6 | CLEAR);
    expect(state.changes).toEqual([]);
  });

  it('ENABLE을 꺼도 이미 선 RESUSSED와 강제 플래그를 지우지 않고 알리지도 않는다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(6);
    resus.write(6);
    expect(resus.resussed).toBe(true);
    expect(resus.forced).toBe(true);
    expect(state.changes).toEqual([[true, true]]);
  });

  it('ENABLE을 끈 채 CLEAR를 쓰면 지운다', () => {
    const { clock, resus } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(6);
    resus.write(6 | CLEAR);
    expect(resus.resussed).toBe(false);
    expect(resus.forced).toBe(false);
    clock.advance(100);
    expect(resus.resussed).toBe(false);
  });
});

describe('ClockResus: FRCE', () => {
  it('ENABLE과 FRCE를 쓰면 멈춤이나 TIMEOUT 없이 바로 발동한다', () => {
    const { resus, state } = setup();
    resus.write(ENABLE | FRCE | 0xff);
    expect(resus.resussed).toBe(true);
    expect(resus.forced).toBe(true);
    expect(state.changes).toEqual([[true, true]]);
  });

  it('ENABLE이 꺼져 있으면 FRCE는 발동하지 않고, ENABLE을 켤 때 발동한다', () => {
    const { resus } = setup();
    resus.write(FRCE | 0xff);
    expect(resus.resussed).toBe(false);
    resus.write(ENABLE | FRCE | 0xff);
    expect(resus.resussed).toBe(true);
  });

  it('FRCE가 남아 있으면 CLEAR를 써도 다시 발동한 채로 남는다', () => {
    const { resus, state } = setup();
    resus.write(ENABLE | FRCE | 6);
    state.changes.length = 0;
    resus.write(ENABLE | FRCE | 6 | CLEAR);
    expect(resus.resussed).toBe(true);
    expect(resus.forced).toBe(true);
    expect(state.changes).toEqual([]);
  });

  it('FRCE를 지우고 CLEAR를 쓰면 풀린다', () => {
    const { resus } = setup();
    resus.write(ENABLE | FRCE | 6);
    resus.write(ENABLE | 6 | CLEAR);
    expect(resus.resussed).toBe(false);
    expect(resus.forced).toBe(false);
  });
});

describe('ClockResus: 리셋', () => {
  it('리셋하면 레지스터 값과 RESUSSED·강제 플래그를 되돌리고 알리지 않는다', () => {
    const { resus, state } = setup({ stopped: true });
    resus.write(ENABLE | FRCE | 3);
    state.changes.length = 0;
    resus.reset();
    expect(resus.read()).toBe(0xff);
    expect(resus.resussed).toBe(false);
    expect(resus.forced).toBe(false);
    expect(state.changes).toEqual([]);
  });

  it('리셋하면 대기 중인 윈도우를 취소한다', () => {
    const { clock, resus, state } = setup({ stopped: true });
    resus.write(ENABLE | 6);
    clock.advance(3);
    resus.reset();
    expect(clock.hasAlarm).toBe(false);
    clock.advance(100);
    expect(resus.resussed).toBe(false);
    expect(state.changes).toEqual([]);
  });
});
