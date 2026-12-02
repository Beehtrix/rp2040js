// 두 코어의 코어별 상태와 공유 상태를 RP2040 버스로 확인한다.
// 계약: docs/design/06-multicore.md. 데이터시트 §2.3.1(SIO), §2.3.2(인터럽트), §2.3.3(이벤트).
import { describe, expect, it } from 'vitest';
import { holdCore1 } from '../test-utils/hold-core1.js';
import { MockClock } from './clock/mock-clock.js';
import { IRQ } from './irq.js';
import { EXC_NMI, EXC_SYSTICK, LOWEST_PRIORITY } from './nvic.js';
import { RP2040 } from './rp2040.js';
import { opcodeLDRimm, opcodeSTR } from './utils/assembler.js';

const SIO_BASE = 0xd0000000;
const BKPT = 0xbe00;

// SIO 오프셋(§2.3.1.12)
const DIV_UDIVIDEND = 0x060;
const DIV_UDIVISOR = 0x064;
const DIV_QUOTIENT = 0x070;
const INTERP0_ACCUM0 = 0x080;
const SPINLOCK0 = 0x100;

// 코어마다 따로 쓰는 명령 자리. 한 명령씩 써 두고 그 주소에서 실행한다.
const CODE = [0x20000000, 0x20001000] as const;

function createRP2040() {
  return new RP2040(new MockClock());
}

/** 코어 `index`가 `opcodes`를 하나씩 실행한다. 명령마다 같은 자리에 쓰고 PC를 맞춘다. */
function exec(rp2040: RP2040, index: 0 | 1, ...opcodes: number[]) {
  const core = rp2040.cores[index];
  for (const opcode of opcodes) {
    rp2040.writeUint16(CODE[index], opcode);
    core.PC = CODE[index];
    core.executeInstruction();
  }
}

describe('현재 코어', () => {
  it('core1이 실행한 LDR은 SIO CPUID 1을 읽는다', () => {
    const rp2040 = createRP2040();
    rp2040.cores[1].registers[1] = SIO_BASE;
    exec(rp2040, 1, opcodeLDRimm(0, 1, 0));
    expect(rp2040.cores[1].registers[0]).toBe(1);
  });

  it('core0이 실행한 LDR은 CPUID 0을 읽는다', () => {
    const rp2040 = createRP2040();
    rp2040.cores[0].registers[1] = SIO_BASE;
    rp2040.cores[0].registers[0] = 0xff;
    exec(rp2040, 0, opcodeLDRimm(0, 1, 0));
    expect(rp2040.cores[0].registers[0]).toBe(0);
  });

  it('명령 밖의 호스트 읽기는 core0으로 본다', () => {
    const rp2040 = createRP2040();
    rp2040.cores[1].registers[1] = SIO_BASE;
    exec(rp2040, 1, opcodeLDRimm(0, 1, 0));
    expect(rp2040.currentCore).toBe(rp2040.cores[0]);
    expect(rp2040.readUint32(SIO_BASE)).toBe(0);
  });

  it('onBreak가 예외를 던져도 현재 코어는 core0으로 돌아온다', () => {
    const rp2040 = createRP2040();
    rp2040.onBreak = () => {
      throw new Error('x');
    };
    expect(() => exec(rp2040, 1, BKPT)).toThrow('x');
    expect(rp2040.currentCore).toBe(rp2040.cores[0]);
    expect(rp2040.readUint32(SIO_BASE)).toBe(0);
  });

  it('rp2040.core는 cores[0]이다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.core).toBe(rp2040.cores[0]);
    expect(rp2040.cores[0].index).toBe(0);
    expect(rp2040.cores[1].index).toBe(1);
  });
});

/** 코어 `index`의 r1을 `base`로 두고 `[r1, #offset]`에 `value`를 쓴다. r0을 쓴다. */
function store(rp2040: RP2040, index: 0 | 1, base: number, offset: number, value: number) {
  const core = rp2040.cores[index];
  core.registers[0] = value;
  core.registers[1] = base;
  exec(rp2040, index, opcodeSTR(0, 1, offset));
}

/** 코어 `index`가 `[base + offset]`을 읽은 값. r0·r1을 쓴다. */
function load(rp2040: RP2040, index: 0 | 1, base: number, offset: number) {
  const core = rp2040.cores[index];
  core.registers[1] = base;
  exec(rp2040, index, opcodeLDRimm(0, 1, offset));
  return core.registers[0];
}

describe('SIO 코어별 블록', () => {
  it('core0과 core1의 나눗셈 결과가 섞이지 않는다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 0, SIO_BASE, DIV_UDIVIDEND, 100);
    store(rp2040, 1, SIO_BASE, DIV_UDIVIDEND, 1000);
    store(rp2040, 0, SIO_BASE, DIV_UDIVISOR, 7);
    store(rp2040, 1, SIO_BASE, DIV_UDIVISOR, 9);
    expect(load(rp2040, 0, SIO_BASE, DIV_QUOTIENT)).toBe(14);
    expect(load(rp2040, 1, SIO_BASE, DIV_QUOTIENT)).toBe(111);
  });

  it('보간기 ACCUM0은 코어마다 따로다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 0, SIO_BASE + INTERP0_ACCUM0, 0, 5);
    store(rp2040, 1, SIO_BASE + INTERP0_ACCUM0, 0, 9);
    expect(load(rp2040, 0, SIO_BASE + INTERP0_ACCUM0, 0)).toBe(5);
    expect(load(rp2040, 1, SIO_BASE + INTERP0_ACCUM0, 0)).toBe(9);
  });

  it('spinlock은 두 코어가 공유한다', () => {
    const rp2040 = createRP2040();
    expect(load(rp2040, 0, SIO_BASE + SPINLOCK0, 40)).toBe(1 << 10);
    expect(load(rp2040, 1, SIO_BASE + SPINLOCK0, 40)).toBe(0);
  });

  it('나눗셈기의 8사이클은 실행한 코어의 cycles에 더한다', () => {
    const rp2040 = createRP2040();
    const core0Cycles = rp2040.cores[0].cycles;
    const core1Cycles = rp2040.cores[1].cycles;
    store(rp2040, 1, SIO_BASE, DIV_UDIVISOR, 3);
    expect(rp2040.cores[0].cycles).toBe(core0Cycles);
    expect(rp2040.cores[1].cycles).toBeGreaterThanOrEqual(core1Cycles + 8);
  });
});

// PPB(§2.4.8)
const PPB_SCB = 0xe000ed00;
const VTOR_OFFSET = 0x08;
const NVIC_ISER = 0xe000e100;
const SYST_BASE = 0xe000e010; // SYST_CSR
const SYST_RVR_OFFSET = 0x04;
const SYST_CVR_OFFSET = 0x08;

describe('코어별 PPB', () => {
  it('core1이 쓴 VTOR은 core1에만 들어간다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 1, PPB_SCB, VTOR_OFFSET, 0x20000000);
    expect(rp2040.cores[1].VTOR).toBe(0x20000000);
    expect(rp2040.cores[0].VTOR).toBe(0);
  });

  it('NVIC ISER는 코어마다 따로다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 1, NVIC_ISER, 0, 1 << 5);
    expect(rp2040.cores[1].nvic.enabled).toBe(1 << 5);
    expect(rp2040.cores[0].nvic.enabled).toBe(0);
    expect(load(rp2040, 0, NVIC_ISER, 0)).toBe(0);
  });

  it('core1 SysTick 만료는 core1에만 pending을 건다', () => {
    const rp2040 = createRP2040();
    const clock = rp2040.clock as MockClock;
    store(rp2040, 1, SYST_BASE, SYST_RVR_OFFSET, 10);
    // CVR에 쓰면 카운터가 0이 되어 다음 tick에 RVR을 다시 읽는다
    store(rp2040, 1, SYST_BASE, SYST_CVR_OFFSET, 0);
    // CLKSOURCE(clk_sys)·TICKINT·ENABLE
    store(rp2040, 1, SYST_BASE, 0, 0b111);
    clock.advance(10);
    expect(rp2040.cores[1].nvic.isSystemPending(EXC_SYSTICK)).toBe(true);
    expect(rp2040.cores[0].nvic.isSystemPending(EXC_SYSTICK)).toBe(false);
  });

  it('core1 리셋은 core1 SysTick만 돌린다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 0, SYST_BASE, SYST_RVR_OFFSET, 1234);
    store(rp2040, 1, SYST_BASE, SYST_RVR_OFFSET, 5678);
    rp2040.cores[1].reset();
    expect(load(rp2040, 0, SYST_BASE, SYST_RVR_OFFSET)).toBe(1234);
    expect(load(rp2040, 1, SYST_BASE, SYST_RVR_OFFSET)).toBe(0xffffff);
  });
});

// IO_BANK0(§2.19.6.1), SYSCFG(§2.21)
const IO_BANK0_BASE = 0x40014000;
const PROC0_INTE0 = 0x100;
const PROC1_INTE0 = 0x130;
const PROC1_INTF0 = 0x140;
const PROC1_INTS0 = 0x150;
const SYSCFG_PROC0_NMI_MASK = 0x40004000;
const SYSCFG_PROC1_NMI_MASK = 0x40004004;
// GPIO_INTR 니블 비트 0. 핀이 low이면 켜져 있다(리셋 직후 GPIO0은 pull-down으로 low).
const LEVEL_LOW = 1;
const EDGE_LOW = 4;

describe('인터럽트 배선', () => {
  it('주변장치 IRQ는 두 코어의 pending에 모두 들어간다', () => {
    const rp2040 = createRP2040();
    rp2040.setInterrupt(IRQ.UART0, true);
    expect(rp2040.cores[0].nvic.pending & (1 << IRQ.UART0)).toBe(1 << IRQ.UART0);
    expect(rp2040.cores[1].nvic.pending & (1 << IRQ.UART0)).toBe(1 << IRQ.UART0);
  });

  it('PROC1_INTE0만 켜면 IRQ 13은 core1에만 올라간다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(IO_BANK0_BASE + PROC1_INTE0, LEVEL_LOW);
    expect(rp2040.cores[1].nvic.pending & (1 << IRQ.IO_BANK0)).toBe(1 << IRQ.IO_BANK0);
    expect(rp2040.cores[0].nvic.pending & (1 << IRQ.IO_BANK0)).toBe(0);
    expect(rp2040.readUint32(IO_BANK0_BASE + PROC1_INTE0)).toBe(LEVEL_LOW);
  });

  it('PROC0_INTE0만 켜면 IRQ 13은 core0에만 올라간다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(IO_BANK0_BASE + PROC0_INTE0, LEVEL_LOW);
    expect(rp2040.cores[0].nvic.pending & (1 << IRQ.IO_BANK0)).toBe(1 << IRQ.IO_BANK0);
    expect(rp2040.cores[1].nvic.pending & (1 << IRQ.IO_BANK0)).toBe(0);
  });

  it('PROC1_INTS0은 (INTR & INTE) | INTF를 읽는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(IO_BANK0_BASE + PROC1_INTF0, EDGE_LOW);
    expect(rp2040.readUint32(IO_BANK0_BASE + PROC1_INTF0)).toBe(EDGE_LOW);
    expect(rp2040.readUint32(IO_BANK0_BASE + PROC1_INTS0)).toBe(EDGE_LOW);
    rp2040.writeUint32(IO_BANK0_BASE + PROC1_INTE0, LEVEL_LOW);
    expect(rp2040.readUint32(IO_BANK0_BASE + PROC1_INTS0)).toBe(EDGE_LOW | LEVEL_LOW);
  });

  it('GPIO 입력 변화는 core1 라인도 다시 계산한다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(IO_BANK0_BASE + PROC1_INTE0, LEVEL_LOW);
    rp2040.gpio[0].setInputValue(true);
    // 레벨 인터럽트가 내려가면 core1 pending을 지울 수 있다(ICPR은 라인이 high면 지우지 못한다)
    rp2040.cores[1].nvic.clearPending(1 << IRQ.IO_BANK0);
    expect(rp2040.cores[1].nvic.pending & (1 << IRQ.IO_BANK0)).toBe(0);
    rp2040.gpio[0].setInputValue(false);
    expect(rp2040.cores[1].nvic.pending & (1 << IRQ.IO_BANK0)).toBe(1 << IRQ.IO_BANK0);
  });

  it('칩 리셋은 PROC1_INTE0·INTF0을 지운다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(IO_BANK0_BASE + PROC1_INTE0, LEVEL_LOW);
    rp2040.writeUint32(IO_BANK0_BASE + PROC1_INTF0, EDGE_LOW);
    rp2040.reset();
    expect(rp2040.readUint32(IO_BANK0_BASE + PROC1_INTE0)).toBe(0);
    expect(rp2040.readUint32(IO_BANK0_BASE + PROC1_INTF0)).toBe(0);
  });

  it('SYSCFG PROC1_NMI_MASK는 core1 값이다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SYSCFG_PROC1_NMI_MASK, 1 << 3);
    expect(rp2040.cores[1].nvic.nmiMask).toBe(1 << 3);
    expect(rp2040.cores[0].nvic.nmiMask).toBe(0);
    expect(rp2040.readUint32(SYSCFG_PROC1_NMI_MASK)).toBe(1 << 3);
  });
});

// §2.3.2: 각 코어의 NMI 신호는 (IRQ 라인 & 그 코어의 NMI 마스크)를 OR한 값이다.
// ICSR.NMIPENDSET 설명(표 128)대로 신호가 다시 올라갈 때만 새로 pending이 된다.
describe('NMI 마스크', () => {
  it('마스크에 든 IRQ가 올라가면 그 마스크를 켠 코어에만 NMI가 pending이 된다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SYSCFG_PROC0_NMI_MASK, 1 << IRQ.UART0);
    rp2040.writeUint32(SYSCFG_PROC1_NMI_MASK, 1 << IRQ.UART1);
    rp2040.setInterrupt(IRQ.UART1, true);
    expect(rp2040.cores[0].nvic.isSystemPending(EXC_NMI)).toBe(false);
    expect(rp2040.cores[1].nvic.isSystemPending(EXC_NMI)).toBe(true);
    rp2040.setInterrupt(IRQ.UART0, true);
    expect(rp2040.cores[0].nvic.isSystemPending(EXC_NMI)).toBe(true);
  });

  it('마스크에 없는 IRQ는 NMI를 올리지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SYSCFG_PROC1_NMI_MASK, 1 << IRQ.UART1);
    rp2040.setInterrupt(IRQ.UART0, true);
    expect(rp2040.cores[1].nvic.isSystemPending(EXC_NMI)).toBe(false);
  });

  it('NMI는 신호가 다시 올라갈 때만 새로 pending이 된다', () => {
    const rp2040 = createRP2040();
    const core1 = rp2040.cores[1];
    rp2040.writeUint32(SYSCFG_PROC1_NMI_MASK, 1 << IRQ.UART0);
    rp2040.setInterrupt(IRQ.UART0, true);
    // 처리기 진입으로 pending이 지워진 상태
    core1.nvic.take(LOWEST_PRIORITY);
    rp2040.setInterrupt(IRQ.UART0, true);
    expect(core1.nvic.isSystemPending(EXC_NMI)).toBe(false);
    rp2040.setInterrupt(IRQ.UART0, false);
    rp2040.setInterrupt(IRQ.UART0, true);
    expect(core1.nvic.isSystemPending(EXC_NMI)).toBe(true);
  });

  it('이미 올라간 IRQ의 마스크 비트를 켜면 NMI가 pending이 된다', () => {
    const rp2040 = createRP2040();
    rp2040.setInterrupt(IRQ.UART0, true);
    rp2040.writeUint32(SYSCFG_PROC1_NMI_MASK, 1 << IRQ.UART0);
    expect(rp2040.cores[1].nvic.isSystemPending(EXC_NMI)).toBe(true);
  });

  it('NMI는 WFI로 잠든 코어를 깨운다', () => {
    const rp2040 = createRP2040();
    const core1 = rp2040.cores[1];
    core1.waiting = true;
    rp2040.writeUint32(SYSCFG_PROC1_NMI_MASK, 1 << IRQ.UART0);
    rp2040.setInterrupt(IRQ.UART0, true);
    expect(core1.waiting).toBe(false);
  });

  it('코어 리셋 뒤에도 NMI 신호가 high면 NMI가 pending으로 남는다', () => {
    // §2.3.2 주의: SYSCFG가 리셋되지 않으면 core1이 bootrom에 들어갈 때 NMI가 걸릴 수 있다
    const rp2040 = createRP2040();
    const core1 = rp2040.cores[1];
    rp2040.writeUint32(SYSCFG_PROC1_NMI_MASK, 1 << IRQ.UART0);
    rp2040.setInterrupt(IRQ.UART0, true);
    core1.nvic.take(LOWEST_PRIORITY);
    core1.reset();
    expect(core1.nvic.isSystemPending(EXC_NMI)).toBe(true);
  });
});

// SIO FIFO(§2.3.1.4, 표 37)
const FIFO_ST = 0x050;
const FIFO_WR = 0x054;
const FIFO_RD = 0x058;
const VLD = 1 << 0;
const RDY = 1 << 1;
const WOF = 1 << 2;
const ROE = 1 << 3;

function pending(rp2040: RP2040, index: 0 | 1, irq: number) {
  return (rp2040.cores[index].nvic.pending & (1 << irq)) !== 0;
}

/** 라인이 내려갔는지 본다. ICPR은 라인이 high인 IRQ의 pending을 지우지 못한다. */
function lineHigh(rp2040: RP2040, index: 0 | 1, irq: number) {
  rp2040.cores[index].nvic.clearPending(1 << irq);
  return pending(rp2040, index, irq);
}

describe('SIO FIFO', () => {
  it('core0이 쓴 값을 core1이 읽는다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 0, SIO_BASE, FIFO_WR, 0x1234);
    expect(load(rp2040, 1, SIO_BASE, FIFO_RD)).toBe(0x1234);
  });

  it('core1이 쓴 값을 core0이 읽는다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 1, SIO_BASE, FIFO_WR, 0xcafe);
    expect(load(rp2040, 0, SIO_BASE, FIFO_RD)).toBe(0xcafe);
  });

  it('리셋 직후 FIFO_ST는 RDY만 선다', () => {
    const rp2040 = createRP2040();
    expect(load(rp2040, 0, SIO_BASE, FIFO_ST)).toBe(RDY);
    expect(load(rp2040, 1, SIO_BASE, FIFO_ST)).toBe(RDY);
  });

  it('받을 값이 있으면 받는 쪽 VLD가 선다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 0, SIO_BASE, FIFO_WR, 1);
    expect(load(rp2040, 1, SIO_BASE, FIFO_ST) & VLD).toBe(VLD);
    expect(load(rp2040, 0, SIO_BASE, FIFO_ST) & VLD).toBe(0);
  });

  it('8개를 쓰면 RDY가 내려가고 9번째 쓰기는 WOF만 세운다', () => {
    const rp2040 = createRP2040();
    for (let value = 1; value <= 9; value++) {
      store(rp2040, 0, SIO_BASE, FIFO_WR, value);
    }
    expect(load(rp2040, 0, SIO_BASE, FIFO_ST)).toBe(WOF);
    const received = [];
    for (let i = 0; i < 8; i++) {
      received.push(load(rp2040, 1, SIO_BASE, FIFO_RD));
    }
    expect(received).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(load(rp2040, 1, SIO_BASE, FIFO_ST) & VLD).toBe(0);
  });

  it('빈 FIFO 읽기는 0을 돌려주고 ROE를 세운다', () => {
    const rp2040 = createRP2040();
    expect(load(rp2040, 1, SIO_BASE, FIFO_RD)).toBe(0);
    expect(load(rp2040, 1, SIO_BASE, FIFO_ST) & ROE).toBe(ROE);
    expect(load(rp2040, 0, SIO_BASE, FIFO_ST) & ROE).toBe(0);
  });

  it('FIFO_ST에 어떤 값을 써도 그 코어의 WOF·ROE만 지운다', () => {
    const rp2040 = createRP2040();
    for (let value = 1; value <= 9; value++) {
      store(rp2040, 0, SIO_BASE, FIFO_WR, value);
    }
    // core1→core0 FIFO는 비어 있어 core0 ROE가 선다
    load(rp2040, 0, SIO_BASE, FIFO_RD);
    expect(load(rp2040, 0, SIO_BASE, FIFO_ST) & (WOF | ROE)).toBe(WOF | ROE);
    // core1 ROE를 세운다: core0 FIFO를 모두 비운 뒤 한 번 더 읽는다
    for (let i = 0; i < 9; i++) {
      load(rp2040, 1, SIO_BASE, FIFO_RD);
    }
    expect(load(rp2040, 1, SIO_BASE, FIFO_ST) & ROE).toBe(ROE);
    store(rp2040, 0, SIO_BASE, FIFO_ST, 0);
    expect(load(rp2040, 0, SIO_BASE, FIFO_ST) & (WOF | ROE)).toBe(0);
    expect(load(rp2040, 1, SIO_BASE, FIFO_ST) & ROE).toBe(ROE);
  });

  it('IRQ 15는 core0의 VLD|WOF|ROE를 따르고 두 NVIC에 보인다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 1, SIO_BASE, FIFO_WR, 7);
    expect(pending(rp2040, 0, IRQ.SIO_PROC0)).toBe(true);
    expect(pending(rp2040, 1, IRQ.SIO_PROC0)).toBe(true);
    expect(lineHigh(rp2040, 0, IRQ.SIO_PROC0)).toBe(true);
    load(rp2040, 0, SIO_BASE, FIFO_RD);
    expect(lineHigh(rp2040, 0, IRQ.SIO_PROC0)).toBe(false);
    // 빈 FIFO 읽기의 ROE도 라인을 올린다
    load(rp2040, 0, SIO_BASE, FIFO_RD);
    expect(lineHigh(rp2040, 1, IRQ.SIO_PROC0)).toBe(true);
    store(rp2040, 0, SIO_BASE, FIFO_ST, 0);
    expect(lineHigh(rp2040, 1, IRQ.SIO_PROC0)).toBe(false);
  });

  it('IRQ 16은 core1 쪽 상태를 따른다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 0, SIO_BASE, FIFO_WR, 7);
    expect(pending(rp2040, 1, IRQ.SIO_PROC1)).toBe(true);
    expect(pending(rp2040, 0, IRQ.SIO_PROC1)).toBe(true);
    expect(pending(rp2040, 0, IRQ.SIO_PROC0)).toBe(false);
    load(rp2040, 1, SIO_BASE, FIFO_RD);
    expect(lineHigh(rp2040, 1, IRQ.SIO_PROC1)).toBe(false);
  });

  it('칩 리셋은 FIFO와 플래그를 지우고 IRQ 15·16을 내린다', () => {
    const rp2040 = createRP2040();
    store(rp2040, 0, SIO_BASE, FIFO_WR, 1);
    store(rp2040, 1, SIO_BASE, FIFO_WR, 2);
    load(rp2040, 1, SIO_BASE, FIFO_RD);
    load(rp2040, 1, SIO_BASE, FIFO_RD);
    rp2040.reset();
    expect(load(rp2040, 0, SIO_BASE, FIFO_ST)).toBe(RDY);
    expect(load(rp2040, 1, SIO_BASE, FIFO_ST)).toBe(RDY);
    expect(pending(rp2040, 0, IRQ.SIO_PROC0)).toBe(false);
    expect(pending(rp2040, 1, IRQ.SIO_PROC1)).toBe(false);
  });
});

const SEV = 0xbf40;
const WFE = 0xbf20;

describe('SEV', () => {
  it('core0의 SEV가 WFE로 잠든 core1을 깨운다', () => {
    const rp2040 = createRP2040();
    exec(rp2040, 1, WFE);
    expect(rp2040.cores[1].waiting).toBe(true);
    exec(rp2040, 0, SEV);
    expect(rp2040.cores[1].waiting).toBe(false);
  });

  it('SEV는 실행한 코어의 이벤트 레지스터를 세우지 않는다', () => {
    const rp2040 = createRP2040();
    exec(rp2040, 0, SEV, WFE);
    expect(rp2040.cores[0].waiting).toBe(true);
  });

  it('잠들지 않은 코어에 보낸 SEV는 다음 WFE를 그냥 지나가게 한다', () => {
    const rp2040 = createRP2040();
    exec(rp2040, 0, SEV);
    exec(rp2040, 1, WFE);
    expect(rp2040.cores[1].waiting).toBe(false);
    exec(rp2040, 1, WFE);
    expect(rp2040.cores[1].waiting).toBe(true);
  });
});

// PSM(§2.13.5). 원자적 별칭: SET +0x2000, CLR +0x3000(§2.1.2).
const PSM_FRCE_OFF_SET = 0x40012004;
const PSM_FRCE_OFF_CLR = 0x40013004;
const PSM_DONE = 0x4001000c;
const PSM_PROC1 = 1 << 16;
const ROM_STACK = 0x20041000;
const ROM_RESET = 0x100;

/** 0번지에 [SP, 리셋 벡터]만 있는 가짜 bootrom을 싣는다. */
function createWithRom() {
  const rp2040 = createRP2040();
  const rom = new Uint32Array(64);
  rom[0] = ROM_STACK;
  rom[1] = ROM_RESET | 1;
  rp2040.loadBootrom(rom);
  return rp2040;
}

describe('core1 리셋과 PSM', () => {
  it('bootrom을 싣지 않으면 core1은 잡혀 있다', () => {
    expect(createRP2040().core1Held).toBe(true);
  });

  it('bootrom을 실으면 core1은 잡혀 있지 않다', () => {
    expect(createWithRom().core1Held).toBe(false);
  });

  it('FRCE_OFF.PROC1을 세우면 core1이 잡히고 DONE.PROC1이 0이다', () => {
    const rp2040 = createWithRom();
    rp2040.writeUint32(PSM_FRCE_OFF_SET, PSM_PROC1);
    expect(rp2040.core1Held).toBe(true);
    expect(rp2040.readUint32(PSM_DONE) & PSM_PROC1).toBe(0);
  });

  it('holdCore1은 core1을 잡는다', () => {
    const rp2040 = createWithRom();
    holdCore1(rp2040);
    expect(rp2040.core1Held).toBe(true);
  });

  it('FRCE_OFF.PROC1을 풀면 core1이 bootrom 리셋 벡터에서 다시 시작한다', () => {
    const rp2040 = createWithRom();
    const core1 = rp2040.cores[1];
    core1.PC = 0x20000400;
    core1.SP = 0x20000800;
    rp2040.writeUint32(PSM_FRCE_OFF_SET, PSM_PROC1);
    expect(core1.PC).toBe(0x20000400);
    rp2040.writeUint32(PSM_FRCE_OFF_CLR, PSM_PROC1);
    expect(core1.PC).toBe(ROM_RESET);
    expect(core1.SP).toBe(ROM_STACK);
    expect(rp2040.core1Held).toBe(false);
  });

  it('core1 리셋은 core0 상태와 FIFO를 바꾸지 않는다', () => {
    const rp2040 = createWithRom();
    store(rp2040, 0, SIO_BASE, FIFO_WR, 0x55);
    rp2040.cores[0].PC = 0x20000400;
    rp2040.writeUint32(PSM_FRCE_OFF_SET, PSM_PROC1);
    rp2040.writeUint32(PSM_FRCE_OFF_CLR, PSM_PROC1);
    expect(rp2040.cores[0].PC).toBe(0x20000400);
    expect(load(rp2040, 1, SIO_BASE, FIFO_RD)).toBe(0x55);
  });

  it('칩 리셋은 두 코어를 bootrom 벡터로 돌리고 FIFO·IRQ 15·16과 aheadNanos를 지운다', () => {
    const rp2040 = createWithRom();
    store(rp2040, 1, SIO_BASE, FIFO_WR, 1);
    store(rp2040, 0, SIO_BASE, FIFO_WR, 2);
    rp2040.scheduler.aheadNanos[0] = 3;
    rp2040.scheduler.aheadNanos[1] = 5;
    rp2040.reset();
    for (const core of rp2040.cores) {
      expect(core.PC).toBe(ROM_RESET);
      expect(core.SP).toBe(ROM_STACK);
      expect(rp2040.scheduler.aheadNanos[core.index]).toBe(0);
    }
    expect(rp2040.currentCore).toBe(rp2040.cores[0]);
    expect(load(rp2040, 0, SIO_BASE, FIFO_ST)).toBe(RDY);
    expect(load(rp2040, 1, SIO_BASE, FIFO_ST)).toBe(RDY);
    expect(pending(rp2040, 0, IRQ.SIO_PROC0)).toBe(false);
    expect(pending(rp2040, 1, IRQ.SIO_PROC1)).toBe(false);
    expect(rp2040.core1Held).toBe(false);
  });
});
