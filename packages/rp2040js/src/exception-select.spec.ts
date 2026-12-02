// 여러 예외가 함께 pending일 때 코어가 어느 예외를 먼저 받는지 RP2040 버스로 확인한다.
// 근거: ARMv6-M 예외 모델. 우선순위 숫자가 작을수록 높고, 같으면 예외 번호가 작은 쪽이 먼저다.
// NMI는 PRIMASK에도 가려지지 않는다. 활성 예외와 같거나 낮은 우선순위는 선점하지 못한다.
// VECTPENDING(ICSR 표 106)이 보고한 예외와 실제로 들어간 예외가 같아야 한다.
import { describe, expect, it } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import { RP2040 } from './rp2040.js';
import { opcodeNOP } from './utils/assembler.js';

const ICSR = 0xe000ed04;
const VTOR = 0xe000ed08;
const SHPR2 = 0xe000ed1c;
const SHPR3 = 0xe000ed20;
const NVIC_ISER = 0xe000e100;
const NVIC_ISPR = 0xe000e200;
const NVIC_IPR0 = 0xe000e400;

const NMIPENDSET = 1 << 31;
const PENDSVSET = 1 << 28;
const PENDSTSET = 1 << 26;
const VECTPENDING_SHIFT = 12;
const VECTPENDING_MASK = 0x1ff;

const EXC_NMI = 2;
const EXC_SVCALL = 11;
const EXC_PENDSV = 14;
const EXC_SYSTICK = 15;
const irqException = (irq: number) => 16 + irq;

const CODE = 0x20000000;
const VECTOR_TABLE = 0x20000100;
const HANDLER = 0x20000200;

function createRP2040() {
  const rp2040 = new RP2040(new MockClock());
  for (let vector = 2; vector < 48; vector++) {
    rp2040.writeUint32(VECTOR_TABLE + vector * 4, HANDLER | 1);
  }
  rp2040.writeUint32(VTOR, VECTOR_TABLE);
  rp2040.writeUint16(CODE, opcodeNOP());
  rp2040.writeUint16(HANDLER, opcodeNOP());
  rp2040.core.SP = 0x20001000;
  rp2040.core.PC = CODE;
  return rp2040;
}

/** 우선순위 레지스터에 2비트 값을 쓴다(상위 비트에 놓인다). */
function setIrqPriority(rp2040: RP2040, irq: number, priority: number) {
  const address = NVIC_IPR0 + (irq & ~3);
  const shift = 8 * (irq & 3) + 6;
  const value = rp2040.readUint32(address) & ~(0x3 << shift);
  rp2040.writeUint32(address, (value | (priority << shift)) >>> 0);
}

function setSvCallPriority(rp2040: RP2040, priority: number) {
  rp2040.writeUint32(SHPR2, (priority << 30) >>> 0);
}

function setSysTickPriority(rp2040: RP2040, priority: number) {
  const value = rp2040.readUint32(SHPR3) & ~(0x3 << 30);
  rp2040.writeUint32(SHPR3, (value | (priority << 30)) >>> 0);
}

function setPendSvPriority(rp2040: RP2040, priority: number) {
  const value = rp2040.readUint32(SHPR3) & ~(0x3 << 22);
  rp2040.writeUint32(SHPR3, (value | (priority << 22)) >>> 0);
}

/** SVCall은 SVC 명령으로만 pending이 된다. 명령 실행 순서를 피하려고 시험에서 직접 세운다. */
function pendSvCall(rp2040: RP2040) {
  rp2040.core.nvic.pendSvCall();
  rp2040.core.exceptionStateChanged(true);
}

function vectPending(rp2040: RP2040) {
  return (rp2040.readUint32(ICSR) >>> VECTPENDING_SHIFT) & VECTPENDING_MASK;
}

type Pend = 'NMI' | 'SVCall' | 'PendSV' | 'SysTick' | `IRQ${number}`;

/** 이름으로 예외를 pending으로 만든다. IRQ는 enable도 켠다. */
function pend(rp2040: RP2040, what: Pend) {
  switch (what) {
    case 'NMI':
      rp2040.writeUint32(ICSR, NMIPENDSET);
      return;
    case 'SVCall':
      pendSvCall(rp2040);
      return;
    case 'PendSV':
      rp2040.writeUint32(ICSR, PENDSVSET);
      return;
    case 'SysTick':
      rp2040.writeUint32(ICSR, PENDSTSET);
      return;
    default: {
      const irq = Number(what.slice(3));
      rp2040.writeUint32(NVIC_ISER, 1 << irq);
      rp2040.writeUint32(NVIC_ISPR, 1 << irq);
    }
  }
}

describe('예외 선택: 같은 우선순위', () => {
  // 모든 예외의 우선순위가 0이다. 예외 번호가 작은 쪽이 먼저다.
  it.each<[string, Pend[], number]>([
    ['NMI가 있으면 NMI', ['IRQ3', 'SysTick', 'PendSV', 'SVCall', 'NMI'], EXC_NMI],
    ['SVCall이 PendSV·SysTick·IRQ보다 먼저', ['IRQ3', 'SysTick', 'PendSV', 'SVCall'], EXC_SVCALL],
    ['PendSV가 SysTick·IRQ보다 먼저', ['IRQ3', 'SysTick', 'PendSV'], EXC_PENDSV],
    ['SysTick이 IRQ보다 먼저', ['IRQ3', 'SysTick'], EXC_SYSTICK],
    ['IRQ는 번호가 작은 쪽이 먼저', ['IRQ9', 'IRQ3', 'IRQ20'], irqException(3)],
  ])('%s', (_name, pending, expected) => {
    const rp2040 = createRP2040();
    for (const what of pending) {
      pend(rp2040, what);
    }
    expect(vectPending(rp2040)).toBe(expected);
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(expected);
  });
});

describe('예외 선택: 우선순위가 다를 때', () => {
  it('IRQ의 우선순위 값이 작으면 번호가 커도 먼저 받는다', () => {
    const rp2040 = createRP2040();
    setIrqPriority(rp2040, 2, 1);
    setIrqPriority(rp2040, 7, 0);
    pend(rp2040, 'IRQ2');
    pend(rp2040, 'IRQ7');
    expect(vectPending(rp2040)).toBe(irqException(7));
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(irqException(7));
  });

  it('SysTick의 우선순위가 IRQ보다 높으면 SysTick을 먼저 받는다', () => {
    const rp2040 = createRP2040();
    setSysTickPriority(rp2040, 0);
    setIrqPriority(rp2040, 1, 1);
    pend(rp2040, 'IRQ1');
    pend(rp2040, 'SysTick');
    expect(vectPending(rp2040)).toBe(EXC_SYSTICK);
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(EXC_SYSTICK);
  });

  it('IRQ의 우선순위가 SysTick보다 높으면 IRQ를 먼저 받는다', () => {
    const rp2040 = createRP2040();
    setSysTickPriority(rp2040, 1);
    setIrqPriority(rp2040, 1, 0);
    pend(rp2040, 'IRQ1');
    pend(rp2040, 'SysTick');
    expect(vectPending(rp2040)).toBe(irqException(1));
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(irqException(1));
  });

  it('IRQ가 SVCall·PendSV보다 우선순위가 높으면 IRQ를 먼저 받는다', () => {
    const rp2040 = createRP2040();
    setSvCallPriority(rp2040, 3);
    setPendSvPriority(rp2040, 2);
    setIrqPriority(rp2040, 5, 1);
    pend(rp2040, 'SVCall');
    pend(rp2040, 'PendSV');
    pend(rp2040, 'IRQ5');
    expect(vectPending(rp2040)).toBe(irqException(5));
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(irqException(5));
  });

  it('우선순위 3으로 같은 PendSV와 SVCall도 번호가 작은 SVCall이 먼저다', () => {
    const rp2040 = createRP2040();
    setSvCallPriority(rp2040, 3);
    setPendSvPriority(rp2040, 3);
    pend(rp2040, 'PendSV');
    pend(rp2040, 'SVCall');
    expect(vectPending(rp2040)).toBe(EXC_SVCALL);
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(EXC_SVCALL);
  });
});

describe('예외 선택: enable과 PRIMASK', () => {
  it('enable되지 않은 높은 우선순위 IRQ는 건너뛰고 낮은 우선순위 SysTick을 받는다', () => {
    const rp2040 = createRP2040();
    setSysTickPriority(rp2040, 2);
    setIrqPriority(rp2040, 4, 0);
    rp2040.writeUint32(NVIC_ISPR, 1 << 4);
    pend(rp2040, 'SysTick');
    expect(vectPending(rp2040)).toBe(EXC_SYSTICK);
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(EXC_SYSTICK);
  });

  it('PRIMASK가 켜져 있으면 SVCall·PendSV·SysTick·IRQ를 받지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.core.PM = true;
    pend(rp2040, 'SVCall');
    pend(rp2040, 'PendSV');
    pend(rp2040, 'SysTick');
    pend(rp2040, 'IRQ0');
    // VECTPENDING은 PRIMASK를 반영하지 않는다(표 106)
    expect(vectPending(rp2040)).toBe(EXC_SVCALL);
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(0);
  });

  it('PRIMASK가 켜져 있어도 NMI는 받는다', () => {
    const rp2040 = createRP2040();
    rp2040.core.PM = true;
    pend(rp2040, 'IRQ0');
    pend(rp2040, 'NMI');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(EXC_NMI);
  });
});

describe('예외 선택: 활성 예외가 있을 때', () => {
  /** IRQ0(우선순위 2)의 처리기 안에 있는 상태를 만든다. */
  function inIrq0Handler() {
    const rp2040 = createRP2040();
    setIrqPriority(rp2040, 0, 2);
    pend(rp2040, 'IRQ0');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(irqException(0));
    return rp2040;
  }

  it('같은 우선순위의 pending IRQ는 선점하지 못한다', () => {
    const rp2040 = inIrq0Handler();
    setIrqPriority(rp2040, 1, 2);
    pend(rp2040, 'IRQ1');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(irqException(0));
  });

  it('더 높은 우선순위의 pending IRQ는 선점한다', () => {
    const rp2040 = inIrq0Handler();
    setIrqPriority(rp2040, 1, 1);
    pend(rp2040, 'IRQ1');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(irqException(1));
  });

  it('같은 우선순위의 PendSV는 선점하지 못하고 더 높은 SysTick은 선점한다', () => {
    const rp2040 = inIrq0Handler();
    setPendSvPriority(rp2040, 2);
    setSysTickPriority(rp2040, 1);
    pend(rp2040, 'PendSV');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(irqException(0));
    pend(rp2040, 'SysTick');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(EXC_SYSTICK);
  });

  it('NMI는 어떤 IRQ 처리기도 선점한다', () => {
    const rp2040 = inIrq0Handler();
    setIrqPriority(rp2040, 0, 0);
    pend(rp2040, 'NMI');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(EXC_NMI);
  });
});

describe('예외 선택: 받은 예외의 pending', () => {
  it('받은 시스템 예외의 pending은 지워지고 받지 않은 예외는 남는다', () => {
    const rp2040 = createRP2040();
    pend(rp2040, 'PendSV');
    pend(rp2040, 'SysTick');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(EXC_PENDSV);
    const icsr = rp2040.readUint32(ICSR);
    expect(icsr & PENDSVSET).toBe(0);
    expect(icsr & PENDSTSET).not.toBe(0);
  });

  it('받은 IRQ의 pending은 지워지고 받지 않은 IRQ는 남는다', () => {
    const rp2040 = createRP2040();
    pend(rp2040, 'IRQ2');
    pend(rp2040, 'IRQ6');
    rp2040.step();
    expect(rp2040.core.IPSR).toBe(irqException(2));
    expect(rp2040.readUint32(NVIC_ISPR)).toBe((1 << 6) >>> 0);
  });
});
