// 코어 사이클 비용을 RP2040 경계(step 뒤 core.cycles 증가분)에서 확인한다.
// 근거: RP2040 데이터시트 표 82(Cortex-M0+ 명령 사이클)와 그 주석.
import { describe, expect, it } from 'vitest';
import { RP2040 } from './rp2040.js';
import { opcodePOP, opcodePUSH } from './utils/assembler.js';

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
