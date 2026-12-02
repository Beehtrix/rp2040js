// WFI·WFE 대기를 푸는 조건을 RP2040 버스와 코어로 확인한다.
// 근거: 데이터시트 §2.4.2.8.2(WFE와 이벤트 레지스터), §2.4.2.8.3(WFI), 표 109(SCR).
// 코어 테스트는 MockClock으로, Simulator 테스트는 가짜 타이머로 진행하므로 결과가 결정적이다.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import { RP2040 } from './rp2040.js';
import { Simulator } from './simulator.js';
import { opcodeNOP, opcodeWFI } from './utils/assembler.js';

const CODE = 0x20000000;
const VECTOR_TABLE = 0x20000100;
const HANDLER = 0x20000200;
const STACK_TOP = 0x20041000;

const VTOR = 0xe000ed08;
const ICSR = 0xe000ed04;
const SCR = 0xe000ed10;
const SHPR3 = 0xe000ed20;
const SYST_CSR = 0xe000e010;
const SYST_RVR = 0xe000e014;
const SYST_CVR = 0xe000e018;
const NVIC_ISER = 0xe000e100;
const NVIC_ISPR = 0xe000e200;
const NVIC_IPR1 = 0xe000e404; // IRQ 4~7 우선순위

// ICSR 비트(ARMv6-M)
const NMIPENDSET = (1 << 31) >>> 0;
const PENDSVSET = 1 << 28;
const PENDSTSET = 1 << 26;
// SCR 비트(표 109)
const SCR_SLEEPONEXIT = 1 << 1;
const SCR_SLEEPDEEP = 1 << 2;
const SCR_SEVONPEND = 1 << 4;

const EXC_NMI = 2;
const EXC_PENDSV = 14;
const EXC_SYSTICK = 15;
const IRQ = 5;
const IRQ_OTHER = 6;

const WFE = 0xbf20;
const BKPT = 0xbe00;
const BRANCH_SELF = 0xe7fe; // b .

/**
 * 대기 명령 하나와 NOP을 두고, 모든 예외 벡터가 BKPT 처리기를 가리키게 한다.
 * 처리기에 들어갔는지는 IPSR로 본다.
 */
function createChip(sleepOpcode = opcodeWFI()) {
  const rp2040 = new RP2040(new MockClock());
  rp2040.writeUint16(CODE, sleepOpcode);
  rp2040.writeUint16(CODE + 2, opcodeNOP());
  rp2040.writeUint16(CODE + 4, BRANCH_SELF);
  rp2040.writeUint16(HANDLER, BKPT);
  for (let vector = 2; vector < 48; vector++) {
    rp2040.writeUint32(VECTOR_TABLE + vector * 4, HANDLER | 1);
  }
  rp2040.writeUint32(VTOR, VECTOR_TABLE);
  const { core } = rp2040;
  core.SP = STACK_TOP;
  core.PC = CODE;
  return { rp2040, core, clock: rp2040.clock as MockClock };
}

/** SysTick을 clk_sys 101사이클(RVR 100 + 1) 주기로 켜고 인터럽트를 허용한다. */
function startSysTick(rp2040: RP2040) {
  rp2040.writeUint32(SYST_RVR, 100);
  rp2040.writeUint32(SYST_CVR, 0);
  rp2040.writeUint32(SYST_CSR, 0b111);
}

// WFI는 PRIMASK를 무시했을 때 활성 예외를 선점할 pending 예외로 풀린다(§2.4.2.8.3).
// 대기를 푼 예외는 다음 명령 경계에서 실행 우선순위(PRIMASK 포함)대로 받는다.
describe('WFI 대기를 푸는 예외', () => {
  it('SysTick 알람이 pending을 세우면 WFI 대기가 풀리고 다음 명령에서 SysTick 처리기로 들어간다', () => {
    const { rp2040, core, clock } = createChip();
    rp2040.step(); // WFI
    expect(core.waiting).toBe(true);
    startSysTick(rp2040);
    clock.advance(10);
    expect(core.waiting).toBe(false);
    rp2040.step();
    expect(core.IPSR).toBe(EXC_SYSTICK);
  });

  it.each([
    ['PENDSVSET', PENDSVSET, EXC_PENDSV],
    ['PENDSTSET', PENDSTSET, EXC_SYSTICK],
    ['NMIPENDSET', NMIPENDSET, EXC_NMI],
  ])('ICSR %s 쓰기는 WFI 대기를 푼다', (_name, bit, exception) => {
    const { rp2040, core } = createChip();
    rp2040.step();
    rp2040.writeUint32(ICSR, bit);
    expect(core.waiting).toBe(false);
    rp2040.step();
    expect(core.IPSR).toBe(exception);
  });

  it('NMI 처리 중 NMIPENDSET을 쓰면 NMI는 반환할 때까지 pending으로 남는다', () => {
    const { rp2040, core } = createChip();
    core.IPSR = EXC_NMI;
    rp2040.writeUint32(ICSR, NMIPENDSET);
    rp2040.step(); // WFI는 같은 우선순위 NMI로 풀리지 않는다
    expect(core.waiting).toBe(true);
    expect(core.IPSR).toBe(EXC_NMI);
    expect(core.nvic.isSystemPending(EXC_NMI)).toBe(true);
  });

  it('NVIC ISPR 쓰기로 enable된 IRQ가 pending되면 WFI 대기가 풀린다', () => {
    const { rp2040, core } = createChip();
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    rp2040.step();
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    expect(core.waiting).toBe(false);
    rp2040.step();
    expect(core.IPSR).toBe(16 + IRQ);
  });

  it('enable되지 않은 IRQ의 pending은 WFI를 깨우지 않고 ISER로 enable하면 깨운다', () => {
    const { rp2040, core } = createChip();
    rp2040.step();
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    expect(core.waiting).toBe(true);
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    expect(core.waiting).toBe(false);
  });

  it('WFI 진입 때 이미 pending인 IRQ가 있으면 PRIMASK=1이어도 잠들지 않고 예외도 받지 않는다', () => {
    const { rp2040, core } = createChip();
    core.PM = true;
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    rp2040.step(); // WFI
    expect(core.waiting).toBe(false);
    rp2040.step(); // NOP
    expect(core.IPSR).toBe(0);
    expect(core.PC).toBe(CODE + 4);
  });

  it('핸들러 모드의 WFI는 활성 예외와 같은 우선순위 IRQ로는 풀리지 않고 더 높은 우선순위 IRQ로 풀린다', () => {
    const { rp2040, core } = createChip();
    // IRQ 5는 우선순위 1, IRQ 6은 우선순위 0이다. IRQ 5 처리기 안에서 WFI를 실행한 상태를 만든다.
    rp2040.writeUint32(NVIC_IPR1, (1 << 14) | (0 << 22));
    rp2040.writeUint32(NVIC_ISER, (1 << IRQ) | (1 << IRQ_OTHER));
    // 처리기 상태를 IPSR만으로 흉내 낸다. NVIC의 활성 IRQ 기록은 없어 우선순위 판단만 확인한다.
    core.IPSR = 16 + IRQ;
    rp2040.step(); // WFI
    rp2040.setInterrupt(IRQ, true);
    expect(core.waiting).toBe(true);
    rp2040.setInterrupt(IRQ_OTHER, true);
    expect(core.waiting).toBe(false);
    rp2040.step();
    expect(core.IPSR).toBe(16 + IRQ_OTHER);
  });

  it('NVIC IPR 쓰기로 pending IRQ가 활성 예외를 선점하게 되면 WFI 대기가 풀린다', () => {
    const { rp2040, core } = createChip();
    // IRQ 5 처리기(우선순위 1) 안의 WFI. pending인 IRQ 6은 우선순위 2라 선점하지 못한다.
    rp2040.writeUint32(NVIC_IPR1, (1 << 14) | (2 << 22));
    rp2040.writeUint32(NVIC_ISER, (1 << IRQ) | (1 << IRQ_OTHER));
    core.IPSR = 16 + IRQ;
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ_OTHER);
    rp2040.step(); // WFI
    expect(core.waiting).toBe(true);
    rp2040.writeUint32(NVIC_IPR1, (1 << 14) | (0 << 22));
    expect(core.waiting).toBe(false);
  });

  it('SHPR3 쓰기로 pending SysTick이 활성 예외를 선점하게 되면 WFI 대기가 풀린다', () => {
    const { rp2040, core } = createChip();
    // IRQ 5 처리기(우선순위 1) 안의 WFI. pending인 SysTick은 우선순위 3이라 선점하지 못한다.
    rp2040.writeUint32(NVIC_IPR1, 1 << 14);
    rp2040.writeUint32(SHPR3, 3 << 30);
    core.IPSR = 16 + IRQ;
    rp2040.writeUint32(ICSR, PENDSTSET);
    rp2040.step(); // WFI
    expect(core.waiting).toBe(true);
    rp2040.writeUint32(SHPR3, 0);
    expect(core.waiting).toBe(false);
  });

  it('PRIMASK=1이면 WFI를 깨운 IRQ를 받지 않고 다음 명령을 이어 실행한다', () => {
    const { rp2040, core } = createChip();
    core.PM = true;
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    rp2040.step();
    rp2040.setInterrupt(IRQ, true);
    expect(core.waiting).toBe(false);
    rp2040.step();
    expect(core.IPSR).toBe(0);
    expect(core.PC).toBe(CODE + 4);
  });
});

// WFE는 이벤트 레지스터나 지금 선점할 수 있는 pending 예외로 풀린다(§2.4.2.8.2).
// SCR.SEVONPEND가 켜져 있으면 새로 pending된 예외가 비활성 IRQ여도 이벤트를 세운다(표 109).
describe('SCR과 WFE', () => {
  it('SCR은 SEVONPEND·SLEEPDEEP·SLEEPONEXIT만 저장하고 리셋값은 0이다', () => {
    const { rp2040 } = createChip();
    expect(rp2040.readUint32(SCR)).toBe(0);
    rp2040.writeUint32(SCR, 0xffffffff);
    expect(rp2040.readUint32(SCR)).toBe(SCR_SEVONPEND | SCR_SLEEPDEEP | SCR_SLEEPONEXIT);
  });

  it('PRIMASK=0이면 enable된 IRQ의 pending이 WFE 대기를 풀고 다음 명령에서 처리기로 들어간다', () => {
    const { rp2040, core } = createChip(WFE);
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    rp2040.step(); // WFE
    expect(core.waiting).toBe(true);
    rp2040.setInterrupt(IRQ, true);
    expect(core.waiting).toBe(false);
    rp2040.step();
    expect(core.IPSR).toBe(16 + IRQ);
  });

  it('SEVONPEND가 꺼져 있으면 enable되지 않은 IRQ의 pending은 WFE 대기를 풀지 않는다', () => {
    const { rp2040, core } = createChip(WFE);
    rp2040.step(); // WFE
    rp2040.setInterrupt(IRQ, true);
    expect(core.waiting).toBe(true);
  });

  it('SEVONPEND가 켜져 있으면 enable되지 않은 IRQ의 pending이 WFE 대기를 풀고 이벤트 레지스터는 남는다', () => {
    const { rp2040, core } = createChip(WFE);
    rp2040.writeUint32(SCR, SCR_SEVONPEND);
    rp2040.step(); // WFE
    rp2040.setInterrupt(IRQ, true);
    expect(core.waiting).toBe(false);
    expect(core.eventRegistered).toBe(true);
    // 받을 수 없는 예외라 처리기로 들어가지 않고 다음 명령을 실행한다
    rp2040.step();
    expect(core.IPSR).toBe(0);
    expect(core.PC).toBe(CODE + 4);
  });

  it('SEVONPEND가 켜져 있어도 이미 pending인 ISPR 비트를 다시 쓰면 이벤트가 생기지 않는다', () => {
    const { rp2040, core } = createChip(WFE);
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    rp2040.writeUint32(SCR, SCR_SEVONPEND);
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    expect(core.eventRegistered).toBe(false);
  });

  it('SEVONPEND로 대기 전에 등록된 이벤트는 다음 WFE를 바로 끝낸다', () => {
    const { rp2040, core } = createChip(WFE);
    rp2040.writeUint32(SCR, SCR_SEVONPEND);
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    rp2040.step(); // WFE
    expect(core.waiting).toBe(false);
    expect(core.PC).toBe(CODE + 2);
    // WFE가 이벤트 레지스터를 지운다(§2.4.2.8.2)
    expect(core.eventRegistered).toBe(false);
  });

  // PRIMASK=1이라 예외는 받지 않으므로 WFE는 SEVONPEND 이벤트로만 깨어난다
  it('SEVONPEND가 켜져 있으면 PRIMASK=1에서도 SysTick 알람의 pending 전이가 WFE 대기를 푼다', () => {
    const { rp2040, core, clock } = createChip(WFE);
    core.PM = true;
    rp2040.writeUint32(SCR, SCR_SEVONPEND);
    rp2040.step(); // WFE
    expect(core.waiting).toBe(true);
    startSysTick(rp2040);
    clock.advance(10);
    expect(core.waiting).toBe(false);
    rp2040.step();
    expect(core.IPSR).toBe(0);
    expect(core.PC).toBe(CODE + 4);
  });

  it.each([
    ['PENDSVSET', PENDSVSET],
    ['PENDSTSET', PENDSTSET],
  ])(
    'SEVONPEND가 켜져 있으면 PRIMASK=1에서도 ICSR %s의 pending 전이가 WFE 대기를 푼다',
    (_name, bit) => {
      const { rp2040, core } = createChip(WFE);
      core.PM = true;
      rp2040.writeUint32(SCR, SCR_SEVONPEND);
      rp2040.step(); // WFE
      expect(core.waiting).toBe(true);
      rp2040.writeUint32(ICSR, bit);
      expect(core.waiting).toBe(false);
      rp2040.step();
      expect(core.IPSR).toBe(0);
      expect(core.PC).toBe(CODE + 4);
    },
  );

  // 이벤트는 pending이 아니던 예외가 pending이 될 때만 생긴다(§2.4.2.8.2 "entering the pending state")
  it.each([
    ['ICSR PENDSVSET 재쓰기', PENDSVSET],
    ['ICSR PENDSTSET 재쓰기', PENDSTSET],
  ])('SEVONPEND가 켜져 있어도 이미 pending인 예외의 %s는 WFE 대기를 풀지 않는다', (_name, bit) => {
    const { rp2040, core } = createChip(WFE);
    core.PM = true;
    rp2040.writeUint32(ICSR, bit);
    rp2040.writeUint32(SCR, SCR_SEVONPEND);
    rp2040.step(); // WFE
    expect(core.waiting).toBe(true);
    rp2040.writeUint32(ICSR, bit);
    expect(core.waiting).toBe(true);
  });

  it('SEVONPEND가 켜져 있어도 SysTick이 이미 pending이면 SysTick 알람은 WFE 대기를 풀지 않는다', () => {
    const { rp2040, core, clock } = createChip(WFE);
    core.PM = true;
    rp2040.writeUint32(ICSR, PENDSTSET);
    rp2040.writeUint32(SCR, SCR_SEVONPEND);
    rp2040.step(); // WFE
    expect(core.waiting).toBe(true);
    startSysTick(rp2040);
    clock.advance(10);
    expect(core.waiting).toBe(true);
  });

  it('core.reset()은 SCR과 이벤트 레지스터를 지워 다음 WFE가 잠든다', () => {
    const { rp2040, core } = createChip(WFE);
    rp2040.writeUint32(SCR, SCR_SEVONPEND);
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ); // SEVONPEND로 이벤트 레지스터가 선다
    core.reset();
    expect(rp2040.readUint32(SCR)).toBe(0);
    core.SP = STACK_TOP;
    core.PC = CODE;
    rp2040.step(); // WFE
    expect(core.waiting).toBe(true);
  });

  it('PRIMASK=1이면 enable된 IRQ의 pending도 SEVONPEND 없이는 WFE를 깨우지 않는다', () => {
    const { rp2040, core } = createChip(WFE);
    core.PM = true;
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    rp2040.step();
    rp2040.setInterrupt(IRQ, true);
    expect(core.waiting).toBe(true);
  });
});

// Simulator는 알람이 있으면 WFI 동안 다음 알람까지 시계를 건너뛴다. SysTick 알람이 대기를 풀어야 실행이 이어진다.
describe('Simulator의 SysTick 깨우기', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('WFI 중 SysTick 알람이 코어를 깨워 처리기의 BKPT가 실행을 멈춘다', () => {
    vi.useFakeTimers();
    const sim = new Simulator();
    const { rp2040 } = sim;
    rp2040.writeUint16(CODE, opcodeWFI());
    rp2040.writeUint16(CODE + 2, BRANCH_SELF);
    rp2040.writeUint16(HANDLER, BKPT);
    rp2040.writeUint32(VECTOR_TABLE + EXC_SYSTICK * 4, HANDLER | 1);
    rp2040.writeUint32(VTOR, VECTOR_TABLE);
    rp2040.core.SP = STACK_TOP;
    rp2040.core.PC = CODE;
    startSysTick(rp2040);
    sim.execute();
    vi.advanceTimersByTime(10);
    expect(sim.executing).toBe(false);
    expect(rp2040.core.IPSR).toBe(EXC_SYSTICK);
  });
});
