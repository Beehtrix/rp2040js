import { describe, expect, it } from 'vitest';
import { formatTime } from './time.js';

describe('formatTime', () => {
  it('시·분·초는 두 자리, 밀리초는 세 자리로 앞을 0으로 채운다', () => {
    expect(formatTime(new Date(2020, 10, 10, 4, 55, 2, 12))).toBe('04:55:02.012');
  });

  it('밀리초가 한 자리면 앞에 0 두 개를 붙인다', () => {
    expect(formatTime(new Date(2020, 10, 10, 0, 0, 0, 5))).toBe('00:00:00.005');
  });

  it('세 자리 밀리초는 그대로 쓴다', () => {
    expect(formatTime(new Date(2020, 10, 10, 23, 59, 59, 999))).toBe('23:59:59.999');
  });
});
