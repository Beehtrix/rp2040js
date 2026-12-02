/**
 * InterruptRegisters의 계약을 칩 모델 없이 확인한다.
 * 라인 설정 함수의 호출 기록만 본다. 규칙은 docs/design/11-interrupt-registers.md에 있다.
 */
import { describe, expect, it, vi } from 'vitest';
import { InterruptRegisters, standardGroup } from './interrupt-registers.js';
import type { InterruptRegistersConfig } from './interrupt-registers.js';

const INTR = 0x00;
const INTE = 0x04;
const INTF = 0x08;
const INTS = 0x0c;

const ATOMIC_NORMAL = 0;
const ATOMIC_XOR = 1;
const ATOMIC_SET = 2;
const ATOMIC_CLEAR = 3;

/** 라인 설정 호출을 기록하는 대체 구현 */
function create(config: InterruptRegistersConfig) {
  const calls: [number, boolean][] = [];
  const ints = new InterruptRegisters((irq, level) => calls.push([irq, level]), config);
  const level = (irq: number) => calls.filter(([n]) => n === irq).pop()?.[1];
  return { ints, calls, level };
}

const basic = { bits: 0xff, intr: INTR, irq: 5 };

// raw·enable·force·status가 만드는 라인 레벨. INTF는 INTS에만 섞인다.
describe('InterruptRegisters: raw·enable·status와 IRQ 라인', () => {
  it('INTE로 연 비트가 켜지면 라인이 오르고 INTR 쓰기로 지우면 내려간다', () => {
    const { ints, level } = create(basic);
    ints.write(INTE, 0x01, ATOMIC_NORMAL);
    ints.set(0x01);
    expect(level(5)).toBe(true);
    expect(ints.read(INTS)).toBe(0x01);
    ints.write(INTR, 0x01, ATOMIC_NORMAL);
    expect(ints.read(INTR)).toBe(0);
    expect(level(5)).toBe(false);
  });

  it('INTE가 닫힌 비트는 raw에 보이지만 라인을 올리지 않는다', () => {
    const { ints, level } = create(basic);
    ints.set(0x02);
    expect(ints.read(INTR)).toBe(0x02);
    expect(ints.read(INTS)).toBe(0);
    expect(level(5)).toBe(false);
  });

  it('INTF는 INTS에 섞이고 INTR에는 섞이지 않는다', () => {
    const { ints, level } = create(basic);
    ints.write(INTF, 0x04, ATOMIC_NORMAL);
    expect(ints.read(INTR)).toBe(0);
    expect(ints.read(INTS)).toBe(0x04);
    expect(level(5)).toBe(true);
    ints.write(INTF, 0, ATOMIC_NORMAL);
    expect(level(5)).toBe(false);
  });

  it('enable·force는 bits로 잘려서 저장된다', () => {
    const { ints } = create({ ...basic, bits: 0x0f });
    ints.write(INTE, 0xffff, ATOMIC_NORMAL);
    ints.write(INTF, 0xffff, ATOMIC_NORMAL);
    expect(ints.read(INTE)).toBe(0x0f);
    expect(ints.read(INTF)).toBe(0x0f);
  });

  it('force가 없는 그룹의 status는 raw & enable이다', () => {
    const { ints, level } = create({
      bits: 0x3,
      intr: 0x18,
      groups: [{ irq: 7, enable: 0x14, status: 0x1c }],
      clear: [0x20],
    });
    ints.write(0x14, 0x1, ATOMIC_NORMAL);
    ints.set(0x3);
    expect(ints.read(0x1c)).toBe(0x1);
    expect(level(7)).toBe(true);
  });
});

// 별칭 종류에 따라 INTR 지우기는 쓴 값의 1인 비트를 지우고, enable·force는 현재 값에 적용된다.
describe('InterruptRegisters: 원자적 별칭', () => {
  it('INTR 지우기는 별칭 종류와 상관없이 쓴 값의 1인 비트를 지운다', () => {
    for (const type of [ATOMIC_NORMAL, ATOMIC_XOR, ATOMIC_SET, ATOMIC_CLEAR]) {
      const { ints } = create(basic);
      ints.set(0x03);
      expect(ints.write(INTR, 0x01, type)).toBe(true);
      expect(ints.read(INTR)).toBe(0x02);
    }
  });

  it('enable·force의 XOR·SET·CLR 별칭은 현재 값에 적용된다', () => {
    const { ints } = create(basic);
    ints.write(INTE, 0x0f, ATOMIC_NORMAL);
    ints.write(INTE, 0x03, ATOMIC_CLEAR);
    expect(ints.read(INTE)).toBe(0x0c);
    ints.write(INTE, 0x30, ATOMIC_SET);
    expect(ints.read(INTE)).toBe(0x3c);
    ints.write(INTE, 0x0c, ATOMIC_XOR);
    expect(ints.read(INTE)).toBe(0x30);
    ints.write(INTF, 0x01, ATOMIC_SET);
    ints.write(INTF, 0x02, ATOMIC_SET);
    expect(ints.read(INTF)).toBe(0x03);
  });
  it('모르는 atomicType은 경고를 남기고 쓴 값을 그대로 저장한다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { ints } = create(basic);
      ints.write(INTE, 0x0f, ATOMIC_NORMAL);
      ints.write(INTE, 0x30, 4);
      expect(ints.read(INTE)).toBe(0x30);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

// 상태를 바꾸는 호출마다 모든 라인을 그룹 순서대로 보낸다. 호출 기록이 계약이다.
describe('InterruptRegisters: 라인 전송 규칙', () => {
  it('레벨이 그대로여도 상태를 바꾸는 호출마다 라인을 보낸다', () => {
    const { ints, calls } = create(basic);
    ints.write(INTE, 0x01, ATOMIC_NORMAL);
    ints.set(0x01);
    calls.length = 0;
    ints.set(0x01);
    ints.refresh();
    ints.write(INTE, 0x01, ATOMIC_NORMAL);
    expect(calls).toEqual([
      [5, true],
      [5, true],
      [5, true],
    ]);
  });

  it('이미 0인 raw를 지우는 INTR 쓰기도 라인을 보낸다', () => {
    const { ints, calls } = create(basic);
    calls.length = 0;
    ints.write(INTR, 0x01, ATOMIC_NORMAL);
    expect(calls).toEqual([[5, false]]);
  });

  it('그룹은 선언한 순서대로 라인을 보내고 raw는 그룹이 공유한다', () => {
    const { ints, calls, level } = create({
      bits: 0x3,
      intr: 0x0,
      groups: [standardGroup(11, 0x4), standardGroup(12, 0x10)],
    });
    ints.write(0x4, 0x1, ATOMIC_NORMAL);
    ints.write(0x10, 0x2, ATOMIC_NORMAL);
    calls.length = 0;
    ints.set(0x3);
    expect(calls).toEqual([
      [11, true],
      [12, true],
    ]);
    ints.clear(0x1);
    expect(level(11)).toBe(false);
    expect(level(12)).toBe(true);
    expect(ints.status(0)).toBe(0);
    expect(ints.status(1)).toBe(0x2);
  });

  it('irq 배열은 status의 비트마다 라인을 구동한다', () => {
    const { ints, level } = create({ bits: 0xf, intr: 0x0, irq: [0, 1, 2, 3] });
    ints.write(INTE, 0xf, ATOMIC_NORMAL);
    ints.set(0x5);
    expect([0, 1, 2, 3].map(level)).toEqual([true, false, true, false]);
  });

  it('reset은 raw·enable·force를 비우고 라인을 내린다', () => {
    const { ints, level } = create(basic);
    ints.write(INTE, 0x01, ATOMIC_NORMAL);
    ints.write(INTF, 0x02, ATOMIC_NORMAL);
    ints.set(0x01);
    expect(level(5)).toBe(true);
    ints.reset();
    expect(level(5)).toBe(false);
    expect([ints.read(INTR), ints.read(INTE), ints.read(INTF)]).toEqual([0, 0, 0]);
  });
});

// 주변장치가 raw 비트를 켜고 끄는 호출의 반환값과 마스크.
describe('InterruptRegisters: 호출자 API', () => {
  it('set·clear·assign은 raw가 바뀌었는지를 돌려준다', () => {
    const { ints } = create(basic);
    expect(ints.set(0x03)).toBe(true);
    expect(ints.set(0x03)).toBe(false);
    expect(ints.clear(0x04)).toBe(false);
    expect(ints.clear(0x01)).toBe(true);
    expect(ints.assign(0x06, 0x04)).toBe(true);
    expect(ints.raw).toBe(0x04);
    expect(ints.assign(0x06, 0x04)).toBe(false);
  });

  it('bits 밖의 비트는 raw에 들어가지 않는다', () => {
    const { ints } = create({ ...basic, bits: 0x0f });
    ints.set(0xff);
    expect(ints.raw).toBe(0x0f);
  });

  it('computed 비트는 raw에 합쳐지고 refresh로 라인에 반영되며 INTR 쓰기로 지워지지 않는다', () => {
    let level = 0;
    const { ints, level: line } = create({ ...basic, computed: () => level });
    ints.write(INTE, 0x01, ATOMIC_NORMAL);
    expect(line(5)).toBe(false);
    level = 1;
    expect(ints.read(INTR)).toBe(1);
    ints.refresh();
    expect(line(5)).toBe(true);
    ints.write(INTR, 0x01, ATOMIC_NORMAL);
    expect(ints.read(INTR)).toBe(1);
    level = 0;
    ints.refresh();
    expect(line(5)).toBe(false);
  });

  it('bits가 32비트 전체이면 INTR 읽기가 양수이고 irq 32개가 라인 31까지 구동한다', () => {
    const { ints, level } = create({
      bits: 0xffffffff,
      intr: INTR,
      irq: Array.from({ length: 32 }, (_, i) => 100 + i),
    });
    ints.write(INTE, 0xffffffff, ATOMIC_NORMAL);
    ints.set(0x80000000);
    expect(ints.read(INTR)).toBe(0x80000000);
    expect(ints.read(INTS)).toBe(0x80000000);
    expect(level(131)).toBe(true);
    expect(level(130)).toBe(false);
  });

  it('irq 배열보다 높은 비트는 라인을 구동하지 않는다', () => {
    const { ints, calls } = create({ bits: 0xf, intr: INTR, irq: [20, 21] });
    ints.write(INTE, 0xf, ATOMIC_NORMAL);
    calls.length = 0;
    ints.set(0xc);
    expect(calls).toEqual([
      [20, false],
      [21, false],
    ]);
  });

  it('computed가 bits 밖 비트를 돌려줘도 raw에서 잘린다', () => {
    const { ints } = create({ ...basic, bits: 0x0f, computed: () => 0xf0 | 0x01 });
    expect(ints.raw).toBe(0x01);
  });

  it('범위 밖 그룹 번호의 status는 0이다', () => {
    const { ints } = create(basic);
    ints.set(0xff);
    expect(ints.status(3)).toBe(0);
  });

  it('맡지 않은 offset은 읽으면 undefined이고 쓰면 false다', () => {
    const { ints, calls } = create(basic);
    calls.length = 0;
    expect(ints.read(0x40)).toBeUndefined();
    expect(ints.write(0x40, 1, ATOMIC_NORMAL)).toBe(false);
    expect(ints.write(INTS, 1, ATOMIC_NORMAL)).toBe(false);
    expect(calls).toEqual([]);
  });
});

// clear 항목의 형태에 따라 INTR 쓰기를 맡는지, 어떤 비트를 지우는지가 달라진다.
describe('InterruptRegisters: clear 설정', () => {
  it('빈 clear는 raw를 읽기 전용으로 두고 INTR 쓰기를 맡지 않는다', () => {
    const { ints } = create({ ...basic, clear: [] });
    ints.set(0x01);
    expect(ints.write(INTR, 0x01, ATOMIC_NORMAL)).toBe(false);
    expect(ints.read(INTR)).toBe(0x01);
  });

  it('INTR과 다른 offset의 지우기는 읽을 수 없고 지정한 비트만 지운다', () => {
    const { ints } = create({
      bits: 0xff,
      intr: 0x18,
      irq: 3,
      clear: [{ offset: 0x50, bits: 0x03 }],
    });
    ints.set(0x0f);
    expect(ints.write(0x18, 0x01, ATOMIC_NORMAL)).toBe(false);
    expect(ints.write(0x50, 0xff, ATOMIC_NORMAL)).toBe(true);
    expect(ints.read(0x18)).toBe(0x0c);
    expect(ints.read(0x50)).toBeUndefined();
  });

  it('status offset과 같은 clear 항목은 status를 읽을 수 있고 쓰면 raw를 지운다', () => {
    const { ints } = create({
      bits: 0xff,
      intr: INTR,
      groups: [standardGroup(1, 0x10), standardGroup(2, 0x20)],
      clear: [INTR, 0x18, 0x28],
    });
    ints.write(0x10, 0x03, ATOMIC_NORMAL);
    ints.set(0x07);
    expect(ints.read(0x18)).toBe(0x03);
    expect(ints.write(0x18, 0x01, ATOMIC_NORMAL)).toBe(true);
    expect(ints.read(INTR)).toBe(0x06);
    expect(ints.write(0x28, 0x02, ATOMIC_NORMAL)).toBe(true);
    expect(ints.read(INTR)).toBe(0x04);
  });

  it('INTR과 같은 offset의 { offset, bits } 항목은 INTR을 읽을 수 있고 지정한 비트만 지운다', () => {
    const { ints } = create({ ...basic, clear: [{ offset: INTR, bits: 0x01 }] });
    ints.set(0x03);
    expect(ints.write(INTR, 0xff, ATOMIC_NORMAL)).toBe(true);
    expect(ints.read(INTR)).toBe(0x02);
  });
});

// 잘못된 설정은 생성할 때 RangeError로 드러난다. 실행 중에는 던지지 않는다.
describe('InterruptRegisters: 생성자 설정 오류', () => {
  const setLine = () => {};

  it('irq와 groups가 둘 다 없거나 둘 다 있으면 RangeError를 던진다', () => {
    expect(() => new InterruptRegisters(setLine, { bits: 1, intr: 0 })).toThrow(RangeError);
    expect(
      () =>
        new InterruptRegisters(setLine, {
          bits: 1,
          intr: 0,
          irq: 1,
          groups: [standardGroup(1, 4)],
        }),
    ).toThrow(RangeError);
  });

  it('bits가 0이면 RangeError를 던진다', () => {
    expect(() => new InterruptRegisters(setLine, { bits: 0, intr: 0, irq: 1 })).toThrow(RangeError);
  });

  it('두 역할이 같은 offset을 쓰면 RangeError를 던진다', () => {
    expect(
      () =>
        new InterruptRegisters(setLine, {
          bits: 1,
          intr: 0,
          groups: [standardGroup(1, 4), standardGroup(2, 4)],
        }),
    ).toThrow(RangeError);
    expect(
      () => new InterruptRegisters(setLine, { bits: 1, intr: 0, irq: 1, clear: [0, 4] }),
    ).toThrow(RangeError);
  });

  it('irq 배열이 비었거나 32개를 넘으면 RangeError를 던진다', () => {
    const many = Array.from({ length: 33 }, (_, i) => i);
    expect(() => new InterruptRegisters(setLine, { bits: 1, intr: 0, irq: [] })).toThrow(
      RangeError,
    );
    expect(() => new InterruptRegisters(setLine, { bits: 1, intr: 0, irq: many })).toThrow(
      RangeError,
    );
  });
  it('groups가 비어 있거나 clear에 같은 offset이 두 번 있으면 RangeError를 던진다', () => {
    expect(() => new InterruptRegisters(setLine, { bits: 1, intr: 0, groups: [] })).toThrow(
      RangeError,
    );
    expect(
      () => new InterruptRegisters(setLine, { bits: 1, intr: 0, irq: 1, clear: [0, 0] }),
    ).toThrow(RangeError);
    expect(
      () => new InterruptRegisters(setLine, { bits: 1, intr: 0, irq: 1, clear: [0x20, 0x20] }),
    ).toThrow(RangeError);
  });
});
