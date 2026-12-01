import { describe, expect, it } from 'vitest';
import { MockClock } from './mock-clock.js';

describe('MockClock', () => {
  it('advance()를 연속 호출하면 각 델타만큼만 시간이 흐른다', () => {
    const clock = new MockClock();
    clock.advance(12);
    clock.advance(17);
    expect(clock.nanos).toEqual(29_000);
  });

  it('advance()는 델타가 지난 시점에 예약된 알람만 실행한다', () => {
    const clock = new MockClock();
    const fired: number[] = [];
    clock.advance(10);
    clock.createAlarm(() => fired.push(clock.nanos)).schedule(15_000);
    clock.advance(14);
    expect(fired).toEqual([]);
    clock.advance(1);
    expect(fired).toEqual([25_000]);
  });
});
