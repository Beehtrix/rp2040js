// Timer32PeriodicAlarm이 한 번 울린 뒤 다음 알람을 한 주기 뒤로 잡는지 확인한다.
// 0ns 뒤로 다시 잡으면 SimulationClock.tick()이 같은 시각의 알람을 끝없이 처리한다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { Timer32, Timer32PeriodicAlarm, TimerMode } from './timer32.js';

/** 1 MHz 타이머: 카운터 1이 1µs다. */
const FREQ = 1_000_000;

/** 알람 횟수를 센다. 같은 시각에 계속 다시 울리면 tick()이 끝나지 않으므로 상한을 넘으면 예외로 끊는다. */
function makeAlarm(timer: Timer32, target: number) {
  const state = { count: 0 };
  const alarm = new Timer32PeriodicAlarm(timer, () => {
    state.count++;
    if (state.count > 5) {
      throw new Error('알람이 같은 시각에 반복해서 울렸다');
    }
  });
  alarm.target = target;
  alarm.enable = true;
  return state;
}

describe('Timer32PeriodicAlarm 재예약', () => {
  it('Decrement 모드 TOP 0xffffffff에서 target에 닿은 뒤 2^32 카운트 뒤에 다시 울린다', () => {
    const clock = new MockClock();
    const timer = new Timer32(clock, FREQ);
    timer.mode = TimerMode.Decrement;
    timer.set(10);
    const alarm = makeAlarm(timer, 0);

    clock.advance(10);
    expect(alarm.count).toBe(1);

    clock.advance(2 ** 32 - 1);
    expect(alarm.count).toBe(1);
    clock.advance(1);
    expect(alarm.count).toBe(2);
  });

  it('Decrement 모드 TOP 0xff에서 target에 닿은 뒤 TOP+1 카운트 뒤에 다시 울린다', () => {
    const clock = new MockClock();
    const timer = new Timer32(clock, FREQ);
    timer.mode = TimerMode.Decrement;
    timer.top = 0xff;
    timer.set(10);
    const alarm = makeAlarm(timer, 0);

    clock.advance(10);
    expect(alarm.count).toBe(1);

    clock.advance(0xff);
    expect(alarm.count).toBe(1);
    clock.advance(1);
    expect(alarm.count).toBe(2);
  });

  it('Increment 모드 TOP 0xffffffff에서 target에 닿은 뒤 2^32 카운트 뒤에 다시 울린다', () => {
    const clock = new MockClock();
    const timer = new Timer32(clock, FREQ);
    const alarm = makeAlarm(timer, 5);

    clock.advance(5);
    expect(alarm.count).toBe(1);

    clock.advance(2 ** 32 - 1);
    expect(alarm.count).toBe(1);
    clock.advance(1);
    expect(alarm.count).toBe(2);
  });
});

describe('Timer32 prescaler 변경', () => {
  it('멈춘 카운터의 prescaler를 바꿔도 멈춘 채로 있다', () => {
    const clock = new MockClock();
    const timer = new Timer32(clock, FREQ);
    timer.enable = false;
    timer.set(100);

    timer.prescaler = 2;

    expect(timer.enable).toBe(false);
    clock.advance(1000);
    expect(timer.counter).toBe(100);
  });

  it('도는 카운터의 prescaler를 바꿔도 계속 돌고 새 분주비로 센다', () => {
    const clock = new MockClock();
    const timer = new Timer32(clock, FREQ);
    timer.set(0);

    timer.prescaler = 4;

    expect(timer.enable).toBe(true);
    clock.advance(40);
    expect(timer.counter).toBe(10);
  });
});
