import { describe, expect, it, vi } from 'vitest';
import { RP2040 } from './rp2040.js';

const NOP = 0xbf00;
const BKPT = 0xbe00;
const SIO_CPUID = 0xd0000000;
const VTOR = 0xe000ed08;
const WATCHDOG_SCRATCH0 = 0x4005800c;

/** 가짜 bootrom을 실어 core1이 잡혀 있지 않게 한다. 두 코어는 NOP과 BKPT를 실행할 수 있다. */
function createChip() {
  const rp2040 = new RP2040();
  const rom = new Uint32Array(64);
  rom[0] = 0x20041000;
  rom[1] = 0x101;
  rp2040.loadBootrom(rom);
  const [core0, core1] = rp2040.cores;
  rp2040.writeUint16(0x20000000, NOP);
  rp2040.writeUint16(0x20000002, NOP);
  rp2040.writeUint16(0x20001000, NOP);
  rp2040.writeUint16(0x20001002, NOP);
  core0.PC = 0x20000000;
  core1.PC = 0x20001000;
  return { rp2040, debug: rp2040.debug, core0, core1 };
}

describe('DebugControl 코어와 멈춤', () => {
  it('두 코어를 칩의 코어 순서대로 알린다', () => {
    const { rp2040, debug } = createChip();
    expect(debug.cores).toBe(rp2040.cores);
  });

  it('코어를 멈추면 스케줄러의 디버거 정지 표시에 반영하고 풀면 되돌린다', () => {
    const { rp2040, debug, core0, core1 } = createChip();
    expect(debug.isHalted(core1)).toBe(false);
    debug.setHalted(core1, true);
    expect(debug.isHalted(core1)).toBe(true);
    expect(debug.isHalted(core0)).toBe(false);
    expect(rp2040.scheduler.debugHalted[1]).toBe(true);
    debug.setHalted(core1, false);
    expect(debug.isHalted(core1)).toBe(false);
  });
});

describe('DebugControl 단계 실행', () => {
  it('혼자 단계 실행하면 고른 코어만 한 명령 진행한다', () => {
    const { debug, core0, core1 } = createChip();
    debug.step(core0, true);
    expect(core0.PC).toBe(0x20000002);
    expect(core1.PC).toBe(0x20001000);
  });

  it('함께 단계 실행하면 앞서 있는 코어 때문에 다른 코어도 먼저 진행한다', () => {
    const { rp2040, debug, core0, core1 } = createChip();
    rp2040.scheduler.aheadNanos[0] = 8;
    debug.step(core0, false);
    expect(core1.PC).toBe(0x20001002);
    expect(core0.PC).toBe(0x20000002);
  });

  it('멈춰 둔 코어는 단계 실행해도 진행하지 않는다', () => {
    const { debug, core0 } = createChip();
    debug.setHalted(core0, true);
    debug.step(core0, true);
    expect(core0.PC).toBe(0x20000000);
  });

  it('단계 실행한 코어가 BKPT를 실행하면 PC를 되돌리고 알림과 반환값 없이 끝난다', () => {
    const { rp2040, debug, core0 } = createChip();
    const listener = vi.fn();
    debug.attach(listener);
    rp2040.writeUint16(0x20000000, BKPT);
    expect(debug.step(core0, true)).toBeUndefined();
    expect(core0.PC).toBe(0x20000000);
    expect(listener).not.toHaveBeenCalled();
  });

  it('단계 실행 중 다른 코어가 BKPT를 실행하면 그 코어를 돌려주고 알림은 보내지 않는다', () => {
    const { rp2040, debug, core0, core1 } = createChip();
    const listener = vi.fn();
    debug.attach(listener);
    rp2040.writeUint16(0x20001000, BKPT);
    // core0이 앞서 있어 core1 차례가 먼저 온다
    rp2040.scheduler.aheadNanos[0] = 8;
    expect(debug.step(core0, false)).toBe(core1);
    expect(core1.PC).toBe(0x20001000);
    expect(core0.PC).toBe(0x20000002);
    expect(listener).not.toHaveBeenCalled();
  });

  it('단계 실행이 끝나면 다음 BKPT는 다시 알린다', () => {
    const { rp2040, debug, core0, core1 } = createChip();
    const listener = vi.fn();
    debug.attach(listener);
    debug.step(core0, true);
    rp2040.writeUint16(0x20001000, BKPT);
    core1.executeInstruction();
    expect(listener).toHaveBeenCalledWith(core1);
  });

  it('단계 실행 중 예외가 나도 알림 막기를 푼다', () => {
    const { rp2040, debug, core0, core1 } = createChip();
    const listener = vi.fn();
    debug.attach(listener);
    vi.spyOn(rp2040.scheduler, 'stepAlone').mockImplementation(() => {
      throw new Error('실패');
    });
    expect(() => debug.step(core0, true)).toThrow('실패');
    rp2040.writeUint16(0x20001000, BKPT);
    core1.executeInstruction();
    expect(listener).toHaveBeenCalledWith(core1);
  });
});

describe('DebugControl BKPT 알림', () => {
  it('core1의 BKPT는 core1 PC만 되돌리고 core1을 알린다', () => {
    const { rp2040, debug, core0, core1 } = createChip();
    const listener = vi.fn();
    debug.attach(listener);
    rp2040.writeUint16(0x20001000, BKPT);
    core1.executeInstruction();
    expect(core1.PC).toBe(0x20001000);
    expect(core0.PC).toBe(0x20000000);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(core1);
  });

  it('붙어 있는 동안에는 원래 onBreak를 부르지 않는다', () => {
    const { rp2040, debug, core0 } = createChip();
    const original = vi.fn();
    rp2040.onBreak = original;
    debug.attach(() => {});
    rp2040.writeUint16(0x20000000, BKPT);
    core0.executeInstruction();
    expect(original).not.toHaveBeenCalled();
  });

  it('떼면 원래 onBreak로 돌아가고 PC를 되돌리지 않는다', () => {
    const { rp2040, debug, core0 } = createChip();
    const original = vi.fn();
    rp2040.onBreak = original;
    const listener = vi.fn();
    const detach = debug.attach(listener);
    detach();
    expect(rp2040.onBreak).toBe(original);
    rp2040.writeUint16(0x20000000, BKPT);
    core0.executeInstruction();
    expect(original).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
    expect(core0.PC).toBe(0x20000002);
  });

  it('뗀 뒤 다시 붙이고 다시 떼도 처음 onBreak로 돌아간다', () => {
    const { rp2040, debug } = createChip();
    const original = vi.fn();
    rp2040.onBreak = original;
    debug.attach(() => {})();
    debug.attach(() => {})();
    expect(rp2040.onBreak).toBe(original);
  });

  it('이미 붙어 있으면 다시 붙일 수 없다', () => {
    const { debug } = createChip();
    debug.attach(() => {});
    expect(() => debug.attach(() => {})).toThrow();
  });

  it('이미 뗀 해제 함수를 다시 불러도 새로 붙인 알림을 떼지 않는다', () => {
    const { rp2040, debug, core0 } = createChip();
    const detachFirst = debug.attach(() => {});
    detachFirst();
    const second = vi.fn();
    debug.attach(second);
    detachFirst();
    rp2040.writeUint16(0x20000000, BKPT);
    core0.executeInstruction();
    expect(second).toHaveBeenCalledWith(core0);
  });
});

describe('DebugControl 메모리 접근', () => {
  it('정렬된 4바이트는 32비트 쓰기 하나로 보내 PPB 레지스터에 반영한다', () => {
    const { rp2040, debug, core0 } = createChip();
    debug.writeMemory(core0, VTOR, Uint8Array.from([0x00, 0x04, 0x00, 0x20]));
    expect(rp2040.readUint32(VTOR)).toBe(0x20000400);
  });

  it('정렬된 4바이트는 주변장치에 워드 값 그대로 쓴다', () => {
    const { rp2040, debug, core0 } = createChip();
    debug.writeMemory(core0, WATCHDOG_SCRATCH0, Uint8Array.from([0x78, 0x56, 0x34, 0x12]));
    expect(rp2040.readUint32(WATCHDOG_SCRATCH0)).toBe(0x12345678);
  });

  it('정렬되지 않은 앞뒤 바이트는 8비트로 쓰고 가운데 워드는 32비트로 쓴다', () => {
    const { rp2040, debug, core0 } = createChip();
    rp2040.writeUint32(0x20000100, 0);
    rp2040.writeUint32(0x20000104, 0);
    rp2040.writeUint32(0x20000108, 0);
    debug.writeMemory(core0, 0x20000103, Uint8Array.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]));
    expect(rp2040.readUint32(0x20000100)).toBe(0xaa000000);
    expect(rp2040.readUint32(0x20000104)).toBe(0xeeddccbb);
    expect(rp2040.readUint32(0x20000108)).toBe(0x000000ff);
  });

  it('읽기는 바이트 배열로 돌려준다', () => {
    const { rp2040, debug, core0 } = createChip();
    rp2040.writeUint32(0x20000100, 0x04030201);
    expect(Array.from(debug.readMemory(core0, 0x20000100, 4))).toEqual([1, 2, 3, 4]);
  });

  it('고른 코어의 관점으로 SIO를 읽고 읽은 뒤에는 현재 코어를 되돌린다', () => {
    const { rp2040, debug, core0, core1 } = createChip();
    expect(debug.readMemory(core1, SIO_CPUID, 4)[0]).toBe(1);
    expect(debug.readMemory(core0, SIO_CPUID, 4)[0]).toBe(0);
    expect(rp2040.currentCore).toBe(core0);
  });

  it('접근 중 예외가 나도 현재 코어를 되돌린다', () => {
    const { rp2040, debug, core1 } = createChip();
    vi.spyOn(rp2040, 'readUint8').mockImplementation(() => {
      throw new Error('실패');
    });
    expect(() => debug.readMemory(core1, 0x20000000, 1)).toThrow('실패');
    expect(rp2040.currentCore).toBe(rp2040.cores[0]);
  });
});
