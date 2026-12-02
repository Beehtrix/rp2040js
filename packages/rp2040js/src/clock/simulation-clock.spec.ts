// SimulationClock 알람 순서를 확인한다.
import { describe, expect, it } from 'vitest';
import { SimulationClock } from './simulation-clock.js';

describe('SimulationClock: 알람 순서', () => {
  it('같은 시각에 예약한 알람은 예약한 순서대로 울린다', () => {
    const clock = new SimulationClock();
    const fired: string[] = [];
    clock.createAlarm(() => fired.push('a')).schedule(100);
    clock.createAlarm(() => fired.push('b')).schedule(100);
    clock.createAlarm(() => fired.push('c')).schedule(100);
    clock.tick(100);
    expect(fired).toEqual(['a', 'b', 'c']);
  });

  it('알람 안에서 지금 시각으로 다시 예약하면 이미 기다리던 알람 뒤에 울린다', () => {
    const clock = new SimulationClock();
    const fired: string[] = [];
    let count = 0;
    const a = clock.createAlarm(() => {
      fired.push('a');
      if (++count < 2) a.schedule(0);
    });
    a.schedule(0);
    clock.createAlarm(() => fired.push('b')).schedule(0);
    clock.tick(0);
    expect(fired).toEqual(['a', 'b', 'a']);
  });

  it('예약 중이거나 취소한 알람을 같은 시각으로 다시 예약하면 같은 시각 알람들의 맨 뒤로 간다', () => {
    const clock = new SimulationClock();
    const fired: string[] = [];
    const a = clock.createAlarm(() => fired.push('a'));
    const b = clock.createAlarm(() => fired.push('b'));
    a.schedule(100);
    b.schedule(100);
    clock.createAlarm(() => fired.push('c')).schedule(100);
    a.schedule(100);
    b.cancel();
    b.schedule(100);
    clock.tick(100);
    expect(fired).toEqual(['c', 'a', 'b']);
  });

  it('다른 시각의 알람은 시각 순서대로 울린다', () => {
    const clock = new SimulationClock();
    const fired: number[] = [];
    clock.createAlarm(() => fired.push(300)).schedule(300);
    clock.createAlarm(() => fired.push(100)).schedule(100);
    clock.createAlarm(() => fired.push(200)).schedule(200);
    clock.tick(300);
    expect(fired).toEqual([100, 200, 300]);
  });
});
