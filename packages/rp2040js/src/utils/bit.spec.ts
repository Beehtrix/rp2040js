import { describe, expect, it } from 'vitest';
import { bitReverse } from './bit.js';

describe('bitReverse', () => {
  it('32비트 값의 비트 순서를 뒤집고 부호 없는 수로 돌려준다', () => {
    expect(bitReverse(0x00000001)).toBe(0x80000000);
    expect(bitReverse(0x12345678)).toBe(0x1e6a2c48);
    expect(bitReverse(0xffffffff)).toBe(0xffffffff);
    expect(bitReverse(0)).toBe(0);
  });
});
