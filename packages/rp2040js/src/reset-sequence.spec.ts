// ResetSequence: 칩 리셋과 RESETS 블록 리셋이 한 표를 쓰는지 확인한다.
// 근거: 데이터시트 §2.14.3 표 203(RESET 비트 0~24).
import { describe, expect, it, vi } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import { ALL_RESET_BLOCKS, ResetBlock, ResetSequence, type ResetStep } from './reset-sequence.js';
import { RP2040 } from './rp2040.js';

const BLOCK_COUNT = 25;

/** 25개 비트를 한 번씩 갖는 표를 만든다. 호출 기록은 `calls`에 쌓인다. */
function fullTable(calls: string[]): ResetStep[] {
  return Array.from({ length: BLOCK_COUNT }, (_, bit) => ({
    block: bit,
    reset: () => {
      calls.push(`bit${bit}`);
    },
  }));
}

describe('ResetSequence: 표 검사', () => {
  it('표 203의 비트 25개가 모두 있으면 만들어진다', () => {
    expect(() => new ResetSequence(fullTable([]), [])).not.toThrow();
  });

  it('빠진 비트가 있으면 만들 때 던진다', () => {
    const table = fullTable([]).filter((step) => step.block !== ResetBlock.TIMER);
    expect(() => new ResetSequence(table, [])).toThrow(/TIMER/);
  });

  it('같은 비트가 두 번 나오면 만들 때 던진다', () => {
    const table = [...fullTable([]), { block: ResetBlock.ADC, reset: () => {} }];
    expect(() => new ResetSequence(table, [])).toThrow(/ADC/);
  });

  it('비트 이름은 표 203의 순서와 같다', () => {
    expect(ResetBlock.ADC).toBe(0);
    expect(ResetBlock.IO_BANK0).toBe(5);
    expect(ResetBlock.TIMER).toBe(21);
    expect(ResetBlock.USBCTRL).toBe(24);
    expect(ALL_RESET_BLOCKS).toBe(0x1ffffff);
  });
});

describe('ResetSequence.resetBlocks()', () => {
  it('켠 비트의 행만 표 순서대로 부른다', () => {
    const calls: string[] = [];
    const table = fullTable(calls);
    // 표 순서를 비트 순서와 다르게 해 "표 순서"와 "비트 순서"를 구분한다
    table.reverse();
    const sequence = new ResetSequence(table, []);
    sequence.resetBlocks((1 << 3) | (1 << 20) | (1 << 7));
    expect(calls).toEqual(['bit20', 'bit7', 'bit3']);
  });

  it('비트가 없는 행은 부르지 않는다', () => {
    const calls: string[] = [];
    const sequence = new ResetSequence(
      [...fullTable(calls), { reset: () => calls.push('칩 전용') }],
      [],
    );
    sequence.resetBlocks(ALL_RESET_BLOCKS);
    expect(calls).not.toContain('칩 전용');
    expect(calls).toHaveLength(BLOCK_COUNT);
  });

  it('행과 후처리에 같은 마스크를 넘긴다', () => {
    const rowMask = vi.fn();
    const afterMask = vi.fn();
    const table = fullTable([]);
    table[4] = { block: 4, reset: rowMask };
    const sequence = new ResetSequence(table, [afterMask]);
    sequence.resetBlocks((1 << 4) | (1 << 9));
    expect(rowMask).toHaveBeenCalledWith((1 << 4) | (1 << 9));
    expect(afterMask).toHaveBeenCalledWith((1 << 4) | (1 << 9));
  });

  it('후처리는 모든 행 뒤에 부른다', () => {
    const calls: string[] = [];
    const sequence = new ResetSequence(fullTable(calls), [() => calls.push('후처리')]);
    sequence.resetBlocks((1 << 0) | (1 << 1));
    expect(calls).toEqual(['bit0', 'bit1', '후처리']);
  });

  it('한 행이 던져도 나머지 행과 후처리를 돌리고 첫 예외를 다시 던진다', () => {
    const calls: string[] = [];
    const table = fullTable(calls);
    table[1] = {
      block: 1,
      reset: () => {
        throw new Error('첫 예외');
      },
    };
    table[2] = {
      block: 2,
      reset: () => {
        throw new Error('둘째 예외');
      },
    };
    const sequence = new ResetSequence(table, [() => calls.push('후처리')]);
    expect(() => sequence.resetBlocks((1 << 0) | (1 << 1) | (1 << 2) | (1 << 3))).toThrow(
      '첫 예외',
    );
    expect(calls).toEqual(['bit0', 'bit3', '후처리']);
  });
});

describe('ResetSequence.resetChip()', () => {
  it('비트가 있는 행과 없는 행을 모두 표 순서대로 돌린다', () => {
    const calls: string[] = [];
    const table: ResetStep[] = [
      { reset: () => calls.push('앞 칩 전용') },
      ...fullTable(calls),
      { reset: () => calls.push('뒤 칩 전용') },
    ];
    new ResetSequence(table, [() => calls.push('후처리')]).resetChip();
    expect(calls[0]).toBe('앞 칩 전용');
    expect(calls.slice(1, 1 + BLOCK_COUNT)).toEqual(
      Array.from({ length: BLOCK_COUNT }, (_, bit) => `bit${bit}`),
    );
    expect(calls.slice(-2)).toEqual(['뒤 칩 전용', '후처리']);
  });

  it('행과 후처리에 모든 비트를 켠 마스크를 넘긴다', () => {
    const afterMask = vi.fn();
    new ResetSequence(fullTable([]), [afterMask]).resetChip();
    expect(afterMask).toHaveBeenCalledWith(ALL_RESET_BLOCKS);
  });

  it('한 행이 던져도 나머지 행과 후처리를 돌리고 첫 예외를 다시 던진다', () => {
    const calls: string[] = [];
    const table: ResetStep[] = [
      {
        reset: () => {
          throw new Error('칩 전용 예외');
        },
      },
      ...fullTable(calls),
    ];
    const sequence = new ResetSequence(table, [() => calls.push('후처리')]);
    expect(() => sequence.resetChip()).toThrow('칩 전용 예외');
    expect(calls).toHaveLength(BLOCK_COUNT + 1);
    expect(calls.at(-1)).toBe('후처리');
  });
});

// 비트마다 그 블록의 주변장치만 리셋하는지 실제 RP2040의 표로 확인한다.
// 비트와 주변장치의 대응은 시험이 데이터시트(표 203)로 따로 가진다.
describe('RP2040의 리셋 표', () => {
  type Resettable = { reset(...args: never[]): void };
  const rp2040Of = () => new RP2040(new MockClock());
  // private 필드는 런타임에 존재한다. 시험에서만 이름으로 꺼낸다.
  const field = (rp2040: RP2040, name: string) =>
    (rp2040 as unknown as Record<string, Resettable>)[name];

  // [비트, 이름, 그 블록을 리셋하는 주변장치 찾기]. JTAG·SYSINFO·TBMAN은 모델에 바뀌는 상태가 없다.
  const OWNERS: Array<[number, string, ((rp2040: RP2040) => Resettable) | null]> = [
    [0, 'ADC', (r) => r.adc],
    [1, 'BUSCTRL', (r) => field(r, 'busCtrl')],
    [2, 'DMA', (r) => r.dma],
    [3, 'I2C0', (r) => r.i2c[0]],
    [4, 'I2C1', (r) => r.i2c[1]],
    [5, 'IO_BANK0', (r) => field(r, 'ioBank0')],
    [6, 'IO_QSPI', (r) => r.ioQspi],
    [7, 'JTAG', null],
    [8, 'PADS_BANK0', (r) => field(r, 'padsBank0')],
    [9, 'PADS_QSPI', (r) => field(r, 'padsQspi')],
    [10, 'PIO0', (r) => r.pio[0]],
    [11, 'PIO1', (r) => r.pio[1]],
    [12, 'PLL_SYS', (r) => r.pllSys],
    [13, 'PLL_USB', (r) => r.pllUsb],
    [14, 'PWM', (r) => r.pwm],
    [15, 'RTC', (r) => field(r, 'rtc')],
    [16, 'SPI0', (r) => r.spi[0]],
    [17, 'SPI1', (r) => r.spi[1]],
    [18, 'SYSCFG', (r) => field(r, 'sysCfg')],
    [19, 'SYSINFO', null],
    [20, 'TBMAN', null],
    [21, 'TIMER', (r) => field(r, 'timer')],
    [22, 'UART0', (r) => r.uart[0]],
    [23, 'UART1', (r) => r.uart[1]],
    [24, 'USBCTRL', (r) => r.usbCtrl],
  ];

  function allResettables(rp2040: RP2040): Resettable[] {
    return OWNERS.flatMap(([, , find]) => (find ? [find(rp2040)] : []));
  }

  it('시험의 대응표가 표 203의 비트 25개를 모두 갖는다', () => {
    expect(OWNERS.map(([bit]) => bit)).toEqual(Array.from({ length: BLOCK_COUNT }, (_, i) => i));
  });

  it.each(OWNERS)('비트 %i(%s)는 그 블록만 리셋한다', (bit, name, find) => {
    expect(ResetBlock[name as keyof typeof ResetBlock]).toBe(bit);
    const rp2040 = rp2040Of();
    const spies = new Map(
      allResettables(rp2040).map((target) => [target, vi.spyOn(target, 'reset')] as const),
    );
    rp2040.resetSequence.resetBlocks(1 << bit);
    const owner = find ? find(rp2040) : null;
    for (const [target, spy] of spies) {
      expect(spy).toHaveBeenCalledTimes(target === owner ? 1 : 0);
    }
  });

  it('칩 리셋은 대응표의 모든 주변장치를 한 번씩 리셋한다', () => {
    const rp2040 = rp2040Of();
    const spies = allResettables(rp2040).map((target) => vi.spyOn(target, 'reset'));
    rp2040.reset();
    for (const spy of spies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
  });

  it('한 블록의 리셋이 던져도 뒤의 블록을 리셋하고 첫 예외를 다시 던진다', () => {
    const rp2040 = rp2040Of();
    const boom = new Error('PWM 리셋 예외');
    vi.spyOn(rp2040.pwm, 'reset').mockImplementation(() => {
      throw boom;
    });
    const uartReset = vi.spyOn(rp2040.uart[0], 'reset');
    // 표 순서에서 PWM(14)이 UART0(22)보다 앞이다
    expect(() => rp2040.resetSequence.resetBlocks((1 << 14) | (1 << 22))).toThrow(boom);
    expect(uartReset).toHaveBeenCalledTimes(1);
  });
});
