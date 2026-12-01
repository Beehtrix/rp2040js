import { describe, expect, it } from 'vitest';
import { FIFO } from './fifo.js';

describe('FIFO', () => {
  it('should successfully push and pull 4 items', () => {
    const fifo = new FIFO(3);
    expect(fifo.empty).toBe(true);
    fifo.push(1);
    expect(fifo.empty).toBe(false);
    fifo.push(2);
    expect(fifo.itemCount).toBe(2);
    expect(fifo.full).toBe(false);
    fifo.push(3);
    expect(fifo.full).toBe(true);
    expect(fifo.pull()).toBe(1);
    expect(fifo.full).toBe(false);
    fifo.push(4);
    expect(fifo.full).toBe(true);
    expect(fifo.pull()).toBe(2);
    expect(fifo.pull()).toBe(3);
    expect(fifo.empty).toBe(false);
    expect(fifo.itemCount).toBe(1);
    expect(fifo.pull()).toBe(4);
    expect(fifo.full).toBe(false);
    expect(fifo.empty).toBe(true);
  });

  describe('peek()', () => {
    it(`should return the next item in the FIFO without affecting the FIFO's content`, () => {
      const fifo = new FIFO(3);
      expect(fifo.empty).toBe(true);
      fifo.push(10);
      expect(fifo.empty).toBe(false);
      fifo.push(20);
      expect(fifo.peek()).toBe(10);
      expect(fifo.itemCount).toBe(2);
      expect(fifo.pull()).toBe(10);
    });
  });

  describe('items', () => {
    it(`should return an array with all the FIFO's content`, () => {
      const fifo = new FIFO(3);
      expect(fifo.empty).toBe(true);
      fifo.push(10);
      fifo.push(20);
      fifo.push(30);
      fifo.pull();
      expect(fifo.items).toEqual([20, 30]);
    });
  });

  describe('capacity', () => {
    it('기본 capacity는 버퍼 크기와 같다', () => {
      const fifo = new FIFO(4);
      expect(fifo.capacity).toBe(4);
      expect(fifo.size).toBe(4);
    });

    it('capacity를 줄이면 FIFO를 비우고 줄어든 크기에서 가득 찬다', () => {
      const fifo = new FIFO(8);
      fifo.push(1);
      fifo.capacity = 4;
      expect(fifo.empty).toBe(true);
      for (let i = 0; i < 6; i++) {
        fifo.push(i);
      }
      expect(fifo.itemCount).toBe(4);
      expect(fifo.full).toBe(true);
    });

    it('capacity가 0이면 FULL이면서 EMPTY이고 push·pull은 효과가 없다', () => {
      const fifo = new FIFO(4);
      fifo.capacity = 0;
      fifo.push(1);
      expect(fifo.itemCount).toBe(0);
      expect(fifo.full).toBe(true);
      expect(fifo.empty).toBe(true);
      expect(fifo.pull()).toBe(0);
    });

    it('버퍼 크기보다 큰 capacity는 버퍼 크기로 제한한다', () => {
      const fifo = new FIFO(4);
      fifo.capacity = 100;
      expect(fifo.capacity).toBe(4);
    });
  });
});
