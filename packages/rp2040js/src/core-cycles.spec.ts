// 코어 사이클 비용을 RP2040 경계(step 뒤 core.cycles 증가분)에서 확인한다.
// 근거: RP2040 데이터시트 표 82(Cortex-M0+ 명령 사이클)와 그 주석.
import { describe, expect, it } from 'vitest';
import { RP2040 } from './rp2040.js';
import { Simulator } from './simulator.js';
import {
  opcodeNOP,
  opcodePOP,
  opcodePUSH,
  opcodeSVC,
  opcodeUDF,
  opcodeWFI,
} from './utils/assembler.js';

const CODE = 0x20000000;
const STACK_TOP = 0x20001000;
const [r4, r5, r6, r7] = [4, 5, 6, 7];

/** 명령 하나를 실행하고 core.cycles 증가분을 돌려준다. */
function cyclesOf(opcode: number) {
  const rp2040 = new RP2040();
  rp2040.writeUint16(CODE, opcode);
  rp2040.core.PC = CODE;
  rp2040.core.SP = STACK_TOP - 0x40;
  // POP {PC}가 돌아갈 주소(Thumb 비트가 선 RAM 주소)
  for (let offset = 0; offset < 0x40; offset += 4) {
    rp2040.writeUint32(STACK_TOP - 0x40 + offset, CODE | 1);
  }
  const before = rp2040.core.cycles;
  rp2040.step();
  return rp2040.core.cycles - before;
}

const list = (...registers: number[]) => registers.reduce((bits, r) => bits | (1 << r), 0);

describe('PUSH 사이클(표 82: 1+N, N은 LR을 포함한 레지스터 수)', () => {
  it.each([
    { name: 'push {r4}', opcode: opcodePUSH(false, list(r4)), cycles: 2 },
    { name: 'push {lr}', opcode: opcodePUSH(true, 0), cycles: 2 },
    { name: 'push {r4, lr}', opcode: opcodePUSH(true, list(r4)), cycles: 3 },
    { name: 'push {r4-r7, lr}', opcode: opcodePUSH(true, list(r4, r5, r6, r7)), cycles: 6 },
    { name: 'push {r4-r7}', opcode: opcodePUSH(false, list(r4, r5, r6, r7)), cycles: 5 },
  ])('$name 는 $cycles 사이클이다', ({ opcode, cycles }) => {
    expect(cyclesOf(opcode)).toBe(cycles);
  });
});

describe('POP 사이클(표 82: 1+N, PC를 포함하면 3+N, N은 PC를 포함한 레지스터 수)', () => {
  it.each([
    { name: 'pop {r4}', opcode: opcodePOP(false, list(r4)), cycles: 2 },
    { name: 'pop {pc}', opcode: opcodePOP(true, 0), cycles: 4 },
    { name: 'pop {r4, pc}', opcode: opcodePOP(true, list(r4)), cycles: 5 },
    { name: 'pop {r4-r7, pc}', opcode: opcodePOP(true, list(r4, r5, r6, r7)), cycles: 8 },
    { name: 'pop {r4-r7}', opcode: opcodePOP(false, list(r4, r5, r6, r7)), cycles: 5 },
  ])('$name 는 $cycles 사이클이다', ({ opcode, cycles }) => {
    expect(cyclesOf(opcode)).toBe(cycles);
  });
});

// 예외 진입은 처리기 첫 명령 준비까지 15사이클이다(데이터시트 §2.4.3.6.1 "최악 15사이클", 대기 상태 없는 메모리 기준).
// 진입한 걸음이 처리기 첫 명령(NOP, 1사이클)까지 실행하므로 걸음 비용은 15 + 1이다. 고정값으로 쓰는 것은 가정이다.
describe('예외 진입 사이클', () => {
  const ICSR = 0xe000ed04;
  const NVIC_ISER = 0xe000e100;
  const VTOR = 0xe000ed08;
  const VECTOR_TABLE = 0x20000100;
  const HANDLER = 0x20000200;
  const NMIPENDSET = 1 << 31;
  const PENDSVSET = 1 << 28;
  const PENDSTSET = 1 << 26;
  const ENTRY_STEP = 15 + 1;

  function createChip() {
    const rp2040 = new RP2040();
    for (let vector = 2; vector < 48; vector++) {
      rp2040.writeUint32(VECTOR_TABLE + vector * 4, HANDLER | 1);
    }
    rp2040.writeUint32(VTOR, VECTOR_TABLE);
    rp2040.writeUint16(CODE, opcodeNOP());
    rp2040.writeUint16(HANDLER, opcodeNOP());
    rp2040.core.PC = CODE;
    rp2040.core.SP = STACK_TOP;
    return rp2040;
  }

  /** 한 걸음 실행한 core.cycles 증가분 */
  function stepCycles(rp2040: RP2040) {
    const before = rp2040.core.cycles;
    rp2040.step();
    return rp2040.core.cycles - before;
  }

  it('IRQ 진입 걸음은 15 + 처리기 첫 명령이다', () => {
    const rp2040 = createChip();
    rp2040.writeUint32(NVIC_ISER, 1);
    rp2040.setInterrupt(0, true);
    expect(stepCycles(rp2040)).toBe(ENTRY_STEP);
    expect(rp2040.core.IPSR).toBe(16);
  });

  it('NMI 진입 걸음도 같다', () => {
    const rp2040 = createChip();
    rp2040.writeUint32(ICSR, NMIPENDSET);
    expect(stepCycles(rp2040)).toBe(ENTRY_STEP);
    expect(rp2040.core.IPSR).toBe(2);
  });

  it('PendSV 진입 걸음도 같다', () => {
    const rp2040 = createChip();
    rp2040.writeUint32(ICSR, PENDSVSET);
    expect(stepCycles(rp2040)).toBe(ENTRY_STEP);
    expect(rp2040.core.IPSR).toBe(14);
  });

  it('SysTick 진입 걸음도 같다', () => {
    const rp2040 = createChip();
    rp2040.writeUint32(ICSR, PENDSTSET);
    expect(stepCycles(rp2040)).toBe(ENTRY_STEP);
    expect(rp2040.core.IPSR).toBe(15);
  });

  it('SVCall 진입 걸음도 같고 SVC를 실행한 걸음은 1사이클이다', () => {
    const rp2040 = createChip();
    rp2040.writeUint16(CODE, opcodeSVC(0));
    expect(stepCycles(rp2040)).toBe(1);
    expect(stepCycles(rp2040)).toBe(ENTRY_STEP);
    expect(rp2040.core.IPSR).toBe(11);
  });

  it('HardFault 진입은 폴트를 낸 명령의 걸음에 15를 더한다', () => {
    const rp2040 = createChip();
    rp2040.writeUint16(CODE, opcodeUDF(0));
    expect(stepCycles(rp2040)).toBe(1 + 15);
    expect(rp2040.core.IPSR).toBe(3);
  });

  it('WFI에서 깨어난 진입 걸음도 같다', () => {
    const rp2040 = createChip();
    rp2040.writeUint16(CODE, opcodeWFI());
    rp2040.writeUint32(NVIC_ISER, 1);
    rp2040.step();
    expect(rp2040.core.waiting).toBe(true);
    rp2040.setInterrupt(0, true);
    expect(stepCycles(rp2040)).toBe(ENTRY_STEP);
    expect(rp2040.core.IPSR).toBe(16);
  });

  it('진입 중 스택 쓰기 폴트로 HardFault로 승격돼도 15는 한 번만 더한다', () => {
    const rp2040 = createChip();
    // IRQ 프레임(SP-0x20)은 SRAM 끝(0x20042000) 밖이라 폴트가 나고, 그 아래 HardFault 프레임은 SRAM 안이다
    rp2040.core.SP = 0x20042020;
    rp2040.writeUint32(NVIC_ISER, 1);
    rp2040.setInterrupt(0, true);
    expect(stepCycles(rp2040)).toBe(ENTRY_STEP);
    expect(rp2040.core.IPSR).toBe(3);
  });

  it('처리기 첫 명령이 폴트를 내 한 걸음에 진입이 두 번 끝나면 15를 두 번 더한다', () => {
    const rp2040 = createChip();
    rp2040.writeUint16(HANDLER, opcodeUDF(0));
    rp2040.writeUint32(ICSR, PENDSVSET);
    // PendSV 진입 15 + UDF 1 + HardFault 진입 15
    expect(stepCycles(rp2040)).toBe(15 + 1 + 15);
    expect(rp2040.core.IPSR).toBe(3);
  });

  it('진입이 끝난 뒤 걸음은 15를 다시 더하지 않는다', () => {
    const rp2040 = createChip();
    rp2040.writeUint32(ICSR, PENDSVSET);
    rp2040.step();
    expect(stepCycles(rp2040)).toBe(1);
  });

  it('걸음 밖에서 부른 진입의 비용은 코어 리셋이 지운다', () => {
    const rp2040 = createChip();
    rp2040.core.exceptionEntry(14);
    rp2040.bootrom[0] = STACK_TOP;
    rp2040.bootrom[1] = CODE | 1;
    rp2040.core.reset();
    expect(stepCycles(rp2040)).toBe(1);
  });

  it('스케줄러 경로는 진입한 걸음의 반환값만큼 시계를 진행한다', () => {
    const sim = new Simulator();
    const { rp2040, clock } = sim;
    for (let vector = 2; vector < 48; vector++) {
      rp2040.writeUint32(VECTOR_TABLE + vector * 4, HANDLER | 1);
    }
    rp2040.writeUint32(VTOR, VECTOR_TABLE);
    rp2040.writeUint16(CODE, opcodeNOP());
    rp2040.writeUint16(HANDLER, opcodeNOP());
    rp2040.core.PC = CODE;
    rp2040.core.SP = STACK_TOP;
    rp2040.writeUint32(ICSR, PENDSVSET);
    const before = clock.nanos;
    rp2040.scheduler.executeNext(clock);
    // clk_sys 125 MHz: 사이클당 8ns
    expect(clock.nanos - before).toBeCloseTo(ENTRY_STEP * 8, 6);
  });
});
