// PacingTimer의 TREQ 시각 계산을 표로 확인한다. DMA·클록 레지스터 없이 숫자만 넣는다.
// 기준 주기는 8 ns(clk_sys 125 MHz)다. 기대 시각은 누산기 정의(주기마다 X를 더하고 Y 이상이면 TREQ, Y를 뺀다)에서 손으로 구했다.
import { describe, expect, it } from 'vitest';
import { PacingTimer } from './dma-pacing.js';

const T = 8;

/** `start`부터 `after`를 지나 TREQ를 `n`번 연달아 받은 시각의 주기 번호 목록 */
function cycles(x: number, y: number, n: number, options: { start?: number; cycle?: number } = {}) {
  const { start = 0, cycle = T } = options;
  const timer = new PacingTimer();
  timer.restart(x, y, start);
  const result: number[] = [];
  let at = start;
  for (let i = 0; i < n; i++) {
    const next = timer.nextTreq(at, cycle);
    if (next === null) {
      break;
    }
    result.push(Math.round((next - start) / cycle));
    at = next;
  }
  return result;
}

describe('PacingTimer: X/Y 비율', () => {
  it.each([
    { x: 1, y: 1, expected: [1, 2, 3, 4, 5] },
    { x: 1, y: 2, expected: [2, 4, 6, 8, 10] },
    { x: 1, y: 3, expected: [3, 6, 9, 12, 15] },
    { x: 2, y: 3, expected: [2, 3, 5, 6, 8] },
    { x: 3, y: 5, expected: [2, 4, 5, 7, 9] },
    { x: 1, y: 1000, expected: [1000, 2000, 3000] },
    { x: 2, y: 1000, expected: [500, 1000, 1500] },
    { x: 7, y: 4, expected: [1, 2, 3, 4, 5] },
  ])('X=$x, Y=$y: 주기 $expected 에서 TREQ가 나온다', ({ x, y, expected }) => {
    expect(cycles(x, y, expected.length)).toEqual(expected);
  });

  it('X가 Y 이상이면 매 주기 한 번만 낸다(주기당 최대 1회)', () => {
    expect(cycles(100, 3, 4)).toEqual([1, 2, 3, 4]);
    expect(cycles(65535, 1, 3)).toEqual([1, 2, 3]);
  });

  it('긴 구간에서 TREQ 수가 정확히 floor(주기 × X / Y)이다', () => {
    const list = cycles(2, 3, 2000);
    expect(list[list.length - 1]).toBeLessThanOrEqual(3000);
    expect(list.length).toBe(2000);
    expect(cycles(2, 3, 2001)[2000]).toBeGreaterThan(3000);
  });

  it('X=0이면 TREQ를 내지 않는다', () => {
    expect(cycles(0, 5, 3)).toEqual([]);
  });

  it('Y=0이면 TREQ를 내지 않는다', () => {
    expect(cycles(3, 0, 3)).toEqual([]);
  });

  it('X와 Y가 모두 0(리셋값)이면 TREQ를 내지 않는다', () => {
    expect(cycles(0, 0, 3)).toEqual([]);
  });
});

describe('PacingTimer: 시각과 위상', () => {
  it('조회 시각보다 엄격히 뒤인 첫 TREQ를 돌려준다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 2, 0);
    expect(timer.nextTreq(0, T)).toBe(16);
    expect(timer.nextTreq(15.9, T)).toBe(16);
    expect(timer.nextTreq(16, T)).toBe(32);
    expect(timer.nextTreq(31, T)).toBe(32);
  });

  it('TREQ 시각을 한 번 쓴 뒤 같은 시각으로 다시 조회하면 다음 TREQ다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 1, 0);
    expect(timer.nextTreq(8, T)).toBe(16);
  });

  it('시작 시각이 위상의 기준이다', () => {
    expect(cycles(1, 3, 3, { start: 100 })).toEqual([3, 6, 9]);
    const timer = new PacingTimer();
    timer.restart(1, 3, 100);
    expect(timer.nextTreq(100, T)).toBe(124);
  });

  it('조회가 시작 시각보다 이르면 시작 뒤 첫 TREQ를 돌려준다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 3, 100);
    expect(timer.nextTreq(0, T)).toBe(124);
  });

  it('조회 시각이 TREQ 사이에 있으면 그 위상을 이어 간다(조회 때 다시 시작하지 않는다)', () => {
    const timer = new PacingTimer();
    timer.restart(1, 10, 0); // TREQ는 80, 160, 240 ns
    expect(timer.nextTreq(100, T)).toBe(160);
    expect(timer.nextTreq(161, T)).toBe(240);
  });

  it('restart하면 누산기를 0으로 하고 새 시작 시각부터 센다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 10, 0);
    expect(timer.nextTreq(100, T)).toBe(160);
    timer.restart(1, 10, 100);
    expect(timer.nextTreq(100, T)).toBe(180);
  });

  it('restart로 X·Y를 바꾸면 새 비율을 쓴다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 10, 0);
    timer.restart(1, 2, 0);
    expect(timer.nextTreq(0, T)).toBe(16);
  });

  it('부동소수 잡음이 낀 조회 시각도 같은 주기 경계로 본다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 2, 0);
    expect(timer.nextTreq(16 + 1e-7, T)).toBe(32);
    expect(timer.nextTreq(16 - 1e-7, T)).toBe(32);
    expect(timer.nextTreq(16 - 0.01, T)).toBe(16);
  });
});

describe('PacingTimer: 큰 시각과 소수 주기', () => {
  // 독립 기준: BigInt로 "c 주기까지 TREQ 수 = floor(c·X/Y)"에서 직접 구한다.
  function referenceCycle(x: number, y: number, from: number) {
    const bx = BigInt(x);
    const by = BigInt(y);
    const count = (c: bigint) => (c * bx) / by;
    const base = count(BigInt(from));
    // 이진 탐색: count(c)가 count(from)보다 커지는 가장 이른 c
    let low = BigInt(from) + BigInt(1);
    let high = BigInt(from) + BigInt(Math.ceil(y / x)) + BigInt(1);
    while (low < high) {
      const mid = (low + high) / BigInt(2);
      if (count(mid) > base) {
        high = mid;
      } else {
        low = mid + BigInt(1);
      }
    }
    return Number(low);
  }

  it.each([
    { x: 7, y: 1000, from: 123456789012 },
    { x: 65534, y: 65535, from: 98765432101 },
    { x: 3, y: 65535, from: 999999999999 },
    { x: 40000, y: 65535, from: 31415926535 },
    // 주기 번호 × X가 2^53(약 9e15)을 넘는다. 주기 번호가 Y의 배수(65535 × 15000012)라 그 주기의 TREQ 수가
    // 정확히 정수다. 한 번에 곱하면 반올림으로 그 정수보다 작아져 TREQ 하나를 잘못 센다.
    { x: 65533, y: 65535, from: 983_025_786_420 },
  ])('X=$x, Y=$y, 주기 $from 뒤 첫 TREQ가 정수 계산과 일치한다', ({ x, y, from }) => {
    const timer = new PacingTimer();
    timer.restart(x, y, 0);
    const next = timer.nextTreq(from * T + 3, T); // 주기 from을 막 지난 시각
    expect(next).not.toBeNull();
    expect((next as number) / T).toBe(referenceCycle(x, y, from));
  });

  it('소수 주기에서도 시각은 시작 + 주기 번호 × 주기 한 번의 곱이다(오차가 쌓이지 않는다)', () => {
    const cycle = 1e9 / 133e6;
    const timer = new PacingTimer();
    timer.restart(1, 1, 0);
    // 1억 번째 TREQ
    const n = 100_000_000;
    expect(timer.nextTreq((n - 1) * cycle, cycle)).toBe(n * cycle);
  });

  it('조회를 연달아 해도 위상이 어긋나지 않는다', () => {
    const cycle = 1e9 / 133e6;
    const timer = new PacingTimer();
    timer.restart(2, 7, 0);
    let at = 0;
    let last = 0;
    for (let i = 1; i <= 20000; i++) {
      const next = timer.nextTreq(at, cycle) as number;
      last = next;
      at = next;
    }
    // 2/7 비율이면 20000번째 TREQ는 주기 70000이다.
    expect(last).toBe(70000 * cycle);
  });
});

describe('PacingTimer: 큰 시각의 부동소수 잡음', () => {
  // 주기 번호가 1e11이면 시각은 7.5e11 ns이고 부동소수 한 단위가 약 1.2e-4 ns다. 알람 시각에 낀 잡음이 주기 경계를 넘어서는 안 된다.
  it('주기 1e11 근처의 TREQ 시각에서 한 단계씩만 나아간다', () => {
    const cycle = 1e9 / 133e6;
    const timer = new PacingTimer();
    timer.restart(1, 1, 0);
    let cycleNumber = 100_000_000_000;
    let at = cycleNumber * cycle;
    for (let i = 0; i < 5; i++) {
      const next = timer.nextTreq(at, cycle) as number;
      cycleNumber++;
      expect(next).toBe(cycleNumber * cycle);
      // 알람이 울린 시각은 계산한 시각과 부동소수 한 단위쯤 다를 수 있다.
      at = next + (i % 2 ? 1 : -1) * Math.abs(next) * 2e-16;
    }
  });
});

describe('PacingTimer: 시작 시각이 큰 값일 때', () => {
  // 시작 시각이 크면 `시작 + 주기 번호 × 주기`의 반올림 오차가 시작 시각의 부동소수 한 단위(수 분 뒤 1e-4 ns 이상)를 따른다.
  // 경과 주기 수가 작아도 이 오차는 작아지지 않는다.
  it.each([
    { mhz: 133, startCycles: 1e10 },
    { mhz: 48, startCycles: 1e11 },
    { mhz: 125.5, startCycles: 1e11 },
  ])(
    'clk_sys $mhz MHz, 주기 $startCycles 에 시작해도 TREQ 시각으로 조회하면 다음 TREQ로 한 주기씩 나아간다',
    ({ mhz, startCycles }) => {
      const cycle = 1e9 / (mhz * 1e6);
      const start = (startCycles + 0.3) * cycle;
      const timer = new PacingTimer();
      timer.restart(1, 1, start);
      let at = start;
      for (let i = 1; i <= 200; i++) {
        const next = timer.nextTreq(at, cycle) as number;
        expect(next).toBeGreaterThan(at);
        expect(Math.round((next - start) / cycle)).toBe(i);
        at = next;
      }
    },
  );
});

describe('PacingTimer: 주기 길이가 바뀔 때', () => {
  it('restart한 뒤에는 이전 주기 길이를 잊어 첫 조회가 위상을 옮기지 않는다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 3, 0);
    expect(timer.nextTreq(0, 8)).toBe(24);
    timer.restart(1, 3, 100); // 그 사이 clk_sys가 바뀌었다
    expect(timer.nextTreq(130, 4)).toBe(136); // restart한 100 ns 기준 9주기째. 이전 주기를 기억하면 130 ns부터 새로 센 142가 된다
  });

  it('주기 길이가 바뀐 뒤 첫 조회에서 위상을 그 시각부터 새로 시작한다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 3, 0);
    expect(timer.nextTreq(0, 8)).toBe(24);
    expect(timer.nextTreq(500, 4)).toBe(512); // 500에서 새 주기 4로 시작: 3주기 뒤
    expect(timer.nextTreq(512, 4)).toBe(524);
  });

  it('주기 길이가 같으면 위상을 유지한다', () => {
    const timer = new PacingTimer();
    timer.restart(1, 3, 0);
    expect(timer.nextTreq(0, 8)).toBe(24);
    expect(timer.nextTreq(30, 8)).toBe(48);
  });
});
