// RegisterTable의 읽기·쓰기 계약을 확인한다. 주변장치 없이 표만 만든다.
import { describe, expect, it, vi } from 'vitest';
import { RegisterTable } from './register-table.js';

describe('RegisterTable: 선언하지 않은 오프셋', () => {
  it('읽기는 undefined이고 쓰기는 처리하지 않았다고 알린다', () => {
    const table = new RegisterTable([{ offset: 0x10 }]);
    expect(table.read(0x14)).toBeUndefined();
    expect(table.write(0x14, 1)).toBe(false);
  });
});

describe('RegisterTable: 읽기·쓰기 레지스터', () => {
  it('리셋값을 읽는다', () => {
    const table = new RegisterTable([{ offset: 0, reset: 0x1234 }]);
    expect(table.read(0)).toBe(0x1234);
  });

  it('리셋값을 지정하지 않으면 0이다', () => {
    const table = new RegisterTable([{ offset: 0 }]);
    expect(table.read(0)).toBe(0);
  });

  it('넓게 쓰면 쓰기 마스크에 든 비트만 남는다', () => {
    const table = new RegisterTable([{ offset: 0, writeMask: 0x00ff0f00 }]);
    expect(table.write(0, 0xffffffff)).toBe(true);
    expect(table.read(0)).toBe(0x00ff0f00);
  });

  it('쓰기 마스크를 지정하지 않으면 32비트를 모두 저장하고 부호 없는 수로 읽는다', () => {
    const table = new RegisterTable([{ offset: 0 }]);
    table.write(0, 0xdeadbeef);
    expect(table.read(0)).toBe(0xdeadbeef);
  });

  it('부호 있는 수로 써도 마스크 뒤 값은 부호 없는 수다', () => {
    const table = new RegisterTable([{ offset: 0, writeMask: 0xffff0000 }]);
    table.write(0, -1);
    expect(table.read(0)).toBe(0xffff0000);
  });

  it('reset()은 쓴 값을 리셋값으로 되돌린다', () => {
    const table = new RegisterTable([{ offset: 0, reset: 0x5, writeMask: 0xff }]);
    table.write(0, 0xaa);
    table.reset();
    expect(table.read(0)).toBe(0x5);
  });

  it('리셋값에도 쓰기 마스크 밖 비트를 넣을 수 있다(읽기 전용 필드가 섞인 레지스터)', () => {
    const table = new RegisterTable([{ offset: 0, reset: 0x10000000, writeMask: 0x0f000000 }]);
    table.write(0, 0xffffffff);
    expect(table.read(0)).toBe(0x1f000000);
  });
});

describe('RegisterTable: 읽기 전용 레지스터', () => {
  it('리셋값을 읽고 쓰기는 값을 바꾸지 않은 채 처리했다고 알린다', () => {
    const table = new RegisterTable([{ offset: 0, access: 'ro', reset: 0x800 }]);
    expect(table.write(0, 0xffffffff)).toBe(true);
    expect(table.read(0)).toBe(0x800);
  });

  it('get이 부호 있는 수를 돌려줘도 부호 없는 수로 읽는다', () => {
    const table = new RegisterTable([{ offset: 0, access: 'ro', get: () => -1 }]);
    expect(table.read(0)).toBe(0xffffffff);
  });

  it('get이 있으면 읽을 때마다 get의 값이다', () => {
    let state = 1;
    const table = new RegisterTable([{ offset: 0, access: 'ro', get: () => state }]);
    expect(table.read(0)).toBe(1);
    state = 7;
    expect(table.read(0)).toBe(7);
  });
});

describe('RegisterTable: 쓰기 전용 레지스터', () => {
  it('읽으면 0이고 쓰기는 처리하지 않은 것으로 알려 블록이 맡게 한다', () => {
    const table = new RegisterTable([{ offset: 0, access: 'wo', reset: 0x55 }]);
    expect(table.read(0)).toBe(0);
    expect(table.write(0, 5)).toBe(false);
  });
});

describe('RegisterTable: 외부 저장소', () => {
  it('get과 set이 있으면 값을 저장소가 가지며 쓸 때 마스크한 값을 set에 넘긴다', () => {
    let stored = 0;
    const set = vi.fn((value: number) => {
      stored = value;
    });
    const table = new RegisterTable([{ offset: 0, writeMask: 0xffffff00, get: () => stored, set }]);
    expect(table.write(0, 0xffffffff)).toBe(true);
    expect(set).toHaveBeenCalledWith(0xffffff00);
    expect(table.read(0)).toBe(0xffffff00);
  });

  it('set만 있으면 표도 값을 저장하고 마스크한 값을 set에 알린다(쓰기 훅)', () => {
    const seen: number[] = [];
    const table = new RegisterTable([
      { offset: 0, writeMask: 0xf, set: (value) => seen.push(value) },
    ]);
    table.write(0, 0xff);
    expect(seen).toEqual([0xf]);
    expect(table.read(0)).toBe(0xf);
  });

  it('reset()은 외부 저장소의 값을 건드리지 않는다', () => {
    let stored = 9;
    const table = new RegisterTable([
      { offset: 0, get: () => stored, set: (value) => (stored = value) },
    ]);
    table.reset();
    expect(stored).toBe(9);
  });
});

describe('RegisterTable: 표 밖 상태가 정하는 비트', () => {
  it('liveBits는 읽을 때마다 저장값에 OR되고 쓰기로 바뀌지 않는다', () => {
    let halted = 0;
    const table = new RegisterTable([
      { offset: 0, reset: 0x10000000, writeMask: 0xff000000, liveBits: () => halted },
    ]);
    expect(table.read(0)).toBe(0x10000000);
    halted = 0x3;
    expect(table.read(0)).toBe(0x10000003);
    table.write(0, 0xffffffff);
    halted = 0;
    expect(table.read(0)).toBe(0xff000000);
  });

  it('읽기 전용 레지스터에도 쓸 수 있다', () => {
    const table = new RegisterTable([{ offset: 0, access: 'ro', liveBits: () => 0x20 }]);
    expect(table.read(0)).toBe(0x20);
  });
});

describe('RegisterTable: 선언 검사', () => {
  it('같은 오프셋을 두 번 선언하면 예외를 던진다', () => {
    expect(() => new RegisterTable([{ offset: 4 }, { offset: 4 }])).toThrow(/0x4/);
  });
});
