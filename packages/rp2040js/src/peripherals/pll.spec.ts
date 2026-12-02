// PLL의 PWR·CS.LOCK과 주파수를 RP2040 버스로 확인한다.
// 레지스터는 데이터시트 표 276(CS)·표 277(PWR)을 따른다.
import { describe, expect, it, vi } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const PLL_SYS_BASE = 0x40028000;
const PLL_USB_BASE = 0x4002c000;
const CS = 0x00;
const PWR = 0x04;
const FBDIV_INT = 0x08;
const PRIM = 0x0c;

const CS_LOCK = 1 << 31;
const PWR_PD = 1 << 0;
const PWR_VCOPD = 1 << 5;

const CLOCKS_BASE = 0x40008000;
const CLK_REF_CTRL = CLOCKS_BASE + 0x30;
const CLK_SYS_CTRL = CLOCKS_BASE + 0x3c;

const MHz = 1_000_000;

/** 12 MHz / 1 * 125 / (6 * 2) = 125 MHz. PWR는 쓰지 않는다. */
function configure(rp2040: RP2040, base: number) {
  rp2040.writeUint32(base + CS, 1);
  rp2040.writeUint32(base + FBDIV_INT, 125);
  rp2040.writeUint32(base + PRIM, (6 << 16) | (2 << 12));
}

describe.each([
  { name: 'PLL_SYS', base: PLL_SYS_BASE, pll: (r: RP2040) => r.pllSys },
  { name: 'PLL_USB', base: PLL_USB_BASE, pll: (r: RP2040) => r.pllUsb },
])('RPPLL($name): 전원과 LOCK', ({ base, pll }) => {
  it('리셋 직후에는 꺼져 있어 LOCK이 0이고 주파수가 0이다', () => {
    const rp2040 = new RP2040(new MockClock());
    configure(rp2040, base);
    expect(rp2040.readUint32(base + CS) & CS_LOCK).toEqual(0);
    expect(pll(rp2040).frequency).toEqual(0);
  });

  it('PWR을 0으로 쓰면 바로 LOCK이 1이 되고 주파수가 나온다', () => {
    const rp2040 = new RP2040(new MockClock());
    configure(rp2040, base);
    rp2040.writeUint32(base + PWR, 0);
    expect(rp2040.readUint32(base + CS) & CS_LOCK).toEqual(CS_LOCK);
    expect(pll(rp2040).frequency).toEqual(125 * MHz);
  });

  it.each([
    { bit: 'PD', value: PWR_PD },
    { bit: 'VCOPD', value: PWR_VCOPD },
  ])('$bit가 1이면 LOCK이 0이고 주파수가 0이다', ({ value }) => {
    const rp2040 = new RP2040(new MockClock());
    configure(rp2040, base);
    rp2040.writeUint32(base + PWR, value);
    expect(rp2040.readUint32(base + CS) & CS_LOCK).toEqual(0);
    expect(pll(rp2040).frequency).toEqual(0);
  });

  it('LOCK은 읽기 전용이라 CS에 써도 바뀌지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(base + CS, CS_LOCK | 1);
    expect(rp2040.readUint32(base + CS) & CS_LOCK).toEqual(0);
  });

  it('PWR 쓰기와 FBDIV 쓰기는 onChange로 알린다', () => {
    const rp2040 = new RP2040(new MockClock());
    const listener = vi.fn();
    pll(rp2040).onChange(listener);
    rp2040.writeUint32(base + PWR, 0);
    rp2040.writeUint32(base + FBDIV_INT, 100);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('PD를 켠 PLL running은 false이고 PD·VCOPD를 모두 끄면 true다', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(pll(rp2040).running).toEqual(false);
    rp2040.writeUint32(base + PWR, 0);
    expect(pll(rp2040).running).toEqual(true);
    rp2040.writeUint32(base + PWR, PWR_VCOPD);
    expect(pll(rp2040).running).toEqual(false);
  });
});

describe('RPPLL: 클록 트리', () => {
  it('clk_sys가 쓰는 PLL을 끄면 clk_sys는 마지막 값을 유지한다', () => {
    const rp2040 = new RP2040(new MockClock());
    configure(rp2040, PLL_SYS_BASE);
    rp2040.writeUint32(PLL_SYS_BASE + PWR, 0);
    rp2040.writeUint32(CLK_REF_CTRL, 0x2);
    rp2040.writeUint32(CLK_SYS_CTRL, 0x1);
    expect(rp2040.clocks.frequency('sys')).toEqual(125 * MHz);
    rp2040.writeUint32(PLL_SYS_BASE + PWR, PWR_PD);
    expect(rp2040.clocks.frequency('sys')).toEqual(125 * MHz);
  });
});
