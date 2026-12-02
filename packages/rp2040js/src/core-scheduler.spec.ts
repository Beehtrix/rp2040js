// 두 코어의 실행 순서와 시계 진행을 확인한다. 계약: docs/design/06-multicore.md "실행 순서".
import { describe, expect, it } from 'vitest';
import { holdCore1 } from '../test-utils/hold-core1.js';
import { MockClock } from './clock/mock-clock.js';
import { SimulationClock } from './clock/simulation-clock.js';
import { RP2040 } from './rp2040.js';
import { Simulator } from './simulator.js';
import { opcodeADDS2, opcodeBT2, opcodeNOP } from './utils/assembler.js';

const SIO_BASE = 0xd0000000;
const SEV = 0xbf40;
const WFE = 0xbf20;
const CODE = [0x20000000, 0x20001000] as const;
const ROM_STACK = 0x20041000;
const ROM_RESET = 0x100;

/** NOP 세 개와 처음으로 돌아가는 `b`. 루프 한 바퀴가 8바이트다. */
function writeNopLoop(rp2040: RP2040, address: number) {
  for (let i = 0; i < 3; i++) {
    rp2040.writeUint16(address + i * 2, opcodeNOP());
  }
  // b address: 대상 = 명령 주소 + 4 + offset
  rp2040.writeUint16(address + 6, opcodeBT2(-10));
}

/** 가짜 bootrom을 싣고 두 코어가 각자 NOP 루프를 돌게 한다. core1은 잡혀 있지 않다. */
function setupBothCores(rp2040: RP2040) {
  const rom = new Uint32Array(64);
  rom[0] = ROM_STACK;
  rom[1] = ROM_RESET | 1;
  rp2040.loadBootrom(rom);
  for (const index of [0, 1] as const) {
    writeNopLoop(rp2040, CODE[index]);
    rp2040.cores[index].PC = CODE[index];
  }
}

function createRP2040() {
  const rp2040 = new RP2040(new MockClock());
  setupBothCores(rp2040);
  return rp2040;
}

/**
 * core0은 `adds r0,#1`, NOP `gap`개, SEV를 되풀이하고 core1은 WFE로 기다렸다가 `adds r1,#1`과 NOP 5개를 실행한다.
 * 깨우는 시각이 경로마다 다르면 두 코어의 진행이 갈린다.
 */
function setupSevWake(rp2040: RP2040, gap: number) {
  setupBothCores(rp2040);
  let a = CODE[0];
  rp2040.writeUint16(a, opcodeADDS2(0, 1));
  a += 2;
  for (let i = 0; i < gap; i++, a += 2) {
    rp2040.writeUint16(a, opcodeNOP());
  }
  rp2040.writeUint16(a, SEV);
  a += 2;
  rp2040.writeUint16(a, opcodeBT2(CODE[0] - (a + 4)));
  let b = CODE[1];
  rp2040.writeUint16(b, WFE);
  b += 2;
  rp2040.writeUint16(b, opcodeADDS2(1, 1));
  b += 2;
  for (let i = 0; i < 5; i++, b += 2) {
    rp2040.writeUint16(b, opcodeNOP());
  }
  rp2040.writeUint16(b, opcodeBT2(CODE[1] - (b + 4)));
}

/** CoreScheduler.executeNext()에서 단일 코어 빠른 경로만 뺀 루프. 알람이 없는 시험용이다. */
function executeGeneralPath(sim: Simulator, iterations: number) {
  const { rp2040, clock } = sim;
  const { scheduler } = rp2040;
  for (let i = 0; i < iterations; i++) {
    const cycleNanos = 1e9 / rp2040.clocks.frequency('sys');
    scheduler.runNext(cycleNanos);
    const lead = scheduler.clockLead;
    if (lead > 0) {
      scheduler.advance(lead);
      clock.tick(lead);
    }
  }
}

function snapshot(sim: Simulator) {
  const [core0, core1] = sim.rp2040.cores;
  return {
    nanos: sim.clock.nanos,
    r0: core0.registers[0],
    r1: core1.registers[1],
    pc0: core0.PC,
    pc1: core1.PC,
  };
}

describe('CoreScheduler', () => {
  it.each([0, 3, 40])(
    'SEV로 깨우는 경우에도 빠른 경로와 일반 경로의 결과가 같다(NOP %i개)',
    (gap) => {
      const fast = new Simulator();
      setupSevWake(fast.rp2040, gap);
      fast.execute();
      fast.stop();
      const general = new Simulator();
      setupSevWake(general.rp2040, gap);
      executeGeneralPath(general, 1_000_000);
      expect(snapshot(fast)).toEqual(snapshot(general));
    },
  );

  it('core1이 잡혀 있으면 명령마다 cycles × clk_sys 주기만큼 시계가 진행한다', () => {
    const iterations = 1_000_000;
    // 칩 A: Simulator. execute() 직후 stop()이라 동기 루프 한 번(상한 1,000,000회)만 돈다.
    const sim = new Simulator();
    setupBothCores(sim.rp2040);
    holdCore1(sim.rp2040);
    sim.execute();
    sim.stop();

    // 칩 B: 변경 전 Simulator 루프
    const clockB = new SimulationClock();
    const chipB = new RP2040(clockB);
    setupBothCores(chipB);
    for (let i = 0; i < iterations; i++) {
      const cycleNanos = 1e9 / chipB.clocks.frequency('sys');
      clockB.tick(chipB.core.executeInstruction() * cycleNanos);
    }

    expect(sim.rp2040.core.PC).toBe(chipB.core.PC);
    expect(sim.clock.nanos).toBe(clockB.nanos);
  });

  it('core1이 WFE로 잠들어 있어도 시계 진행은 단일 코어와 같다', () => {
    // 칩 A: core1은 첫 차례에 WFE를 실행하고 계속 잠든다. 동기 루프 1,000,000회 중 1회가 core1 차례다.
    const sim = new Simulator();
    setupBothCores(sim.rp2040);
    sim.rp2040.writeUint16(CODE[1], WFE);
    sim.execute();
    sim.stop();
    expect(sim.rp2040.cores[1].waiting).toBe(true);
    expect(sim.rp2040.cores[1].PC).toBe(CODE[1] + 2);

    // 칩 B: core0만 같은 명령 수를 실행한다
    const clockB = new SimulationClock();
    const chipB = new RP2040(clockB);
    setupBothCores(chipB);
    for (let i = 0; i < 1_000_000 - 1; i++) {
      const cycleNanos = 1e9 / chipB.clocks.frequency('sys');
      clockB.tick(chipB.core.executeInstruction() * cycleNanos);
    }

    expect(sim.rp2040.core.PC).toBe(chipB.core.PC);
    expect(sim.clock.nanos).toBe(clockB.nanos);
  });

  it('aheadNanos가 작은 코어가 먼저 실행한다', () => {
    const rp2040 = createRP2040();
    rp2040.scheduler.aheadNanos[0] = 10;
    rp2040.scheduler.aheadNanos[1] = 4;
    expect(rp2040.scheduler.runNext(8)).toBe(rp2040.cores[1]);
    expect(rp2040.scheduler.aheadNanos[1]).toBe(12);
    expect(rp2040.scheduler.aheadNanos[0]).toBe(10);
  });

  it('aheadNanos가 같으면 core0이 먼저다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.scheduler.runNext(8)).toBe(rp2040.cores[0]);
    expect(rp2040.scheduler.runNext(8)).toBe(rp2040.cores[1]);
  });

  it('clockLead는 실행 대상 코어 시각의 최솟값이고 advance가 그만큼 줄인다', () => {
    const rp2040 = createRP2040();
    rp2040.scheduler.aheadNanos[0] = 10;
    rp2040.scheduler.aheadNanos[1] = 4;
    expect(rp2040.scheduler.clockLead).toBe(4);
    rp2040.scheduler.advance(4);
    expect(rp2040.scheduler.aheadNanos[0]).toBe(6);
    expect(rp2040.scheduler.aheadNanos[1]).toBe(0);
  });

  it('잠든 코어는 실행하지 않고 깨어나면 깨운 코어의 명령이 끝난 시각에서 이어간다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(CODE[1], WFE);
    rp2040.scheduler.aheadNanos[1] = 0;
    // core0 NOP, core1 WFE
    rp2040.scheduler.runNext(8);
    expect(rp2040.scheduler.runNext(8)).toBe(core1);
    expect(core1.waiting).toBe(true);
    // 잠든 코어도 자기 시각까지는 시계를 붙잡는다
    expect(rp2040.scheduler.clockLead).toBe(8);
    rp2040.scheduler.advance(100);
    expect(rp2040.scheduler.aheadNanos[1]).toBe(0);
    expect(rp2040.scheduler.clockLead).toBe(0);
    // 잠든 동안 core0만 실행한다
    for (let i = 0; i < 5; i++) {
      expect(rp2040.scheduler.runNext(8)).toBe(core0);
    }
    rp2040.scheduler.advance(rp2040.scheduler.clockLead);
    // core0이 SEV로 깨우면 core1은 SEV가 끝난 시각(core0의 시각)에서 이어간다(설계 문서 "실행 순서")
    rp2040.writeUint16(core0.PC, SEV);
    expect(rp2040.scheduler.runNext(8)).toBe(core0);
    expect(core1.waiting).toBe(false);
    expect(rp2040.scheduler.aheadNanos[1]).toBe(8);
    expect(rp2040.scheduler.aheadNanos[0]).toBe(8);
    // 시각이 같으면 core0이 먼저다
    expect(rp2040.scheduler.runNext(8)).toBe(core0);
    expect(rp2040.scheduler.runNext(8)).toBe(core1);
  });

  it('잡힌 core1은 실행하지 않는다', () => {
    const rp2040 = createRP2040();
    holdCore1(rp2040);
    rp2040.scheduler.aheadNanos[0] = 100;
    for (let i = 0; i < 5; i++) {
      expect(rp2040.scheduler.runNext(8)).toBe(rp2040.cores[0]);
    }
    expect(rp2040.scheduler.aheadNanos[1]).toBe(0);
  });

  it('bootrom을 싣지 않은 칩의 core1은 실행하지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    writeNopLoop(rp2040, CODE[0]);
    rp2040.core.PC = CODE[0];
    const core1PC = rp2040.cores[1].PC;
    rp2040.scheduler.aheadNanos[0] = 100;
    expect(rp2040.scheduler.runNext(8)).toBe(rp2040.cores[0]);
    expect(rp2040.cores[1].PC).toBe(core1PC);
  });

  it('두 코어가 모두 실행 대상이 아니면 runNext는 null이다', () => {
    const rp2040 = createRP2040();
    rp2040.cores[0].waiting = true;
    rp2040.cores[1].lockedUp = true;
    expect(rp2040.scheduler.runNext(8)).toBe(null);
    expect(rp2040.scheduler.clockLead).toBe(0);
  });

  it('step()은 core0이 명령 하나를 실행할 때까지 돌고 사이에 core1도 실행한다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    rp2040.step();
    expect(core0.PC).toBe(CODE[0] + 2);
    rp2040.step();
    expect(core0.PC).toBe(CODE[0] + 4);
    expect(core1.PC).toBe(CODE[1] + 2);
    // step()은 시계를 진행하지 않는다
    expect(rp2040.clock.nanos).toBe(0);
  });

  it('core0이 잠들어 있으면 step()은 core0의 executeInstruction 한 번이다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    core0.waiting = true;
    rp2040.step();
    expect(core0.PC).toBe(CODE[0] + 2);
    expect(core1.PC).toBe(CODE[1]);
  });

  it('step(core1)은 core1이 명령 하나를 실행할 때까지 돌고 사이에 core0도 실행한다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    // 같은 시각이면 core0 차례가 먼저 온다
    rp2040.step(core1);
    expect(core1.PC).toBe(CODE[1] + 2);
    expect(core0.PC).toBe(CODE[0] + 2);
    expect(rp2040.clock.nanos).toBe(0);
  });

  it('core1이 잠들어 있으면 step(core1)은 core1의 executeInstruction 한 번이다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    core1.waiting = true;
    rp2040.step(core1);
    expect(core1.PC).toBe(CODE[1] + 2);
    expect(core0.PC).toBe(CODE[0]);
  });

  it('core1이 잡혀 있으면 step(core1)은 아무 명령도 실행하지 않는다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    holdCore1(rp2040);
    const core1PC = core1.PC;
    rp2040.step(core1);
    expect(core1.PC).toBe(core1PC);
    expect(core0.PC).toBe(CODE[0]);
  });

  it('step(core1) 중 core0이 core1을 리셋으로 잡으면 step은 끝난다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    // str r1, [r0] 로 PSM FRCE_OFF.PROC1을 켜고 b . 로 제자리를 돈다
    rp2040.writeUint16(CODE[0], 0x6001);
    rp2040.writeUint16(CODE[0] + 2, 0xe7fe);
    core0.registers[0] = 0x40010004;
    core0.registers[1] = 1 << 16;
    rp2040.scheduler.aheadNanos[1] = 8;
    rp2040.step(core1);
    expect(rp2040.core1Held).toBe(true);
    expect(core0.PC).toBe(CODE[0] + 2);
  });

  it('stepAlone(core1)은 core1만 명령 하나를 실행하고 core1 시각을 늘린다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    rp2040.scheduler.aheadNanos[1] = 8;
    rp2040.stepAlone(core1);
    expect(core1.PC).toBe(CODE[1] + 2);
    expect(core0.PC).toBe(CODE[0]);
    expect(rp2040.scheduler.aheadNanos[1]).toBeGreaterThan(8);
    expect(rp2040.clock.nanos).toBe(0);
  });

  it('core1이 잡혀 있으면 stepAlone(core1)은 아무 명령도 실행하지 않는다', () => {
    const rp2040 = createRP2040();
    const [core0, core1] = rp2040.cores;
    holdCore1(rp2040);
    const core1PC = core1.PC;
    rp2040.stepAlone(core1);
    expect(core1.PC).toBe(core1PC);
    expect(core0.PC).toBe(CODE[0]);
  });

  it('시계 알람 콜백 안의 SIO 접근은 core0으로 본다', () => {
    const sim = new Simulator(new MockClock());
    setupBothCores(sim.rp2040);
    const seen: Array<[number, boolean]> = [];
    sim.clock
      .createAlarm(() => {
        seen.push([sim.rp2040.readUint32(SIO_BASE), sim.rp2040.currentCore === sim.rp2040.core]);
        sim.stop();
      })
      .schedule(1000);
    sim.execute();
    sim.stop();
    expect(seen).toEqual([[0, true]]);
    // 두 코어 모두 실행했다
    expect(sim.rp2040.cores[1].cycles).toBeGreaterThan(0);
  });
});

describe('CoreScheduler 디버거 정지(debugHalted)', () => {
  it('core1을 멈추면 core1이 뒤처져 있어도 runNext는 core0만 실행한다', () => {
    const rp2040 = createRP2040();
    rp2040.scheduler.aheadNanos[0] = 10;
    rp2040.scheduler.setDebugHalted(rp2040.cores[1], true);
    expect(rp2040.scheduler.runNext(8)).toBe(rp2040.cores[0]);
    expect(rp2040.cores[1].PC).toBe(CODE[1]);
  });

  it('core0을 멈추면 runNext는 core1만 실행하고 core1이 잠들면 null이다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint16(CODE[1], WFE);
    rp2040.scheduler.setDebugHalted(rp2040.cores[0], true);
    expect(rp2040.scheduler.runNext(8)).toBe(rp2040.cores[1]);
    expect(rp2040.scheduler.runNext(8)).toBe(null);
    expect(rp2040.cores[0].PC).toBe(CODE[0]);
  });

  it.each(['step', 'stepAlone'] as const)(
    '디버거가 멈춘 코어는 %s() 호출에서도 실행하지 않는다',
    (method) => {
      const rp2040 = createRP2040();
      const [core0, core1] = rp2040.cores;
      rp2040.scheduler.setDebugHalted(core1, true);
      rp2040[method](core1);
      expect(core1.PC).toBe(CODE[1]);
      expect(core1.cycles).toBe(0);
      expect(core0.PC).toBe(CODE[0]);
    },
  );

  it('멈춘 코어의 시각이 시계보다 앞서 있으면 clockLead는 그 시각까지만 시계를 붙잡는다', () => {
    const rp2040 = createRP2040();
    const [core0] = rp2040.cores;
    rp2040.scheduler.aheadNanos[0] = 10;
    rp2040.scheduler.aheadNanos[1] = 30;
    rp2040.scheduler.setDebugHalted(core0, true);
    expect(rp2040.scheduler.clockLead).toBe(10);
    rp2040.scheduler.advance(10);
    expect(rp2040.scheduler.clockLead).toBe(20);
  });

  it('Simulator는 core1이 잡혀 있어도 멈춘 core0을 실행하지 않는다', () => {
    const sim = new Simulator(new MockClock());
    setupBothCores(sim.rp2040);
    holdCore1(sim.rp2040);
    sim.rp2040.scheduler.setDebugHalted(sim.rp2040.cores[0], true);
    sim.execute();
    sim.stop();
    expect(sim.rp2040.cores[0].PC).toBe(CODE[0]);
    expect(sim.rp2040.cores[0].cycles).toBe(0);
  });

  it('Simulator는 core0을 멈추면 core1만 실행하고 시계를 진행한다', () => {
    const sim = new Simulator(new MockClock());
    setupBothCores(sim.rp2040);
    sim.rp2040.scheduler.setDebugHalted(sim.rp2040.cores[0], true);
    sim.execute();
    sim.stop();
    expect(sim.rp2040.cores[0].cycles).toBe(0);
    expect(sim.rp2040.cores[1].cycles).toBeGreaterThan(0);
    expect(sim.clock.nanos).toBeGreaterThan(0);
  });
});

describe('CoreScheduler 실행 한 걸음(executeNext)', () => {
  function create() {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    setupBothCores(rp2040);
    return { clock, rp2040 };
  }

  it('core1이 잡혀 있으면 명령 하나를 실행하고 cycles × clk_sys 주기만큼 시계를 진행해 1을 돌려준다', () => {
    const { clock, rp2040 } = create();
    holdCore1(rp2040);
    expect(rp2040.scheduler.executeNext(clock)).toBe(1);
    expect(rp2040.cores[0].PC).toBe(CODE[0] + 2);
    expect(clock.nanos).toBe(8);
  });

  it('두 코어가 모두 실행 대상이면 core0부터 번갈아 실행하고 시계는 코어 시각의 최솟값까지만 진행한다', () => {
    const { clock, rp2040 } = create();
    const [core0, core1] = rp2040.cores;
    expect(rp2040.scheduler.executeNext(clock)).toBe(1);
    expect(core0.PC).toBe(CODE[0] + 2);
    expect(core1.PC).toBe(CODE[1]);
    // core1은 아직 실행하지 않아 시각이 0이므로 시계가 진행하지 않는다
    expect(clock.nanos).toBe(0);
    expect(rp2040.scheduler.executeNext(clock)).toBe(1);
    expect(core1.PC).toBe(CODE[1] + 2);
    expect(clock.nanos).toBe(8);
  });

  it('chip dormant 중에는 0을 돌려주고 명령도 시계도 진행하지 않는다', () => {
    const { clock, rp2040 } = create();
    rp2040.core.dormant = true;
    expect(rp2040.scheduler.executeNext(clock)).toBe(0);
    expect(rp2040.core.PC).toBe(CODE[0]);
    expect(clock.nanos).toBe(0);
  });

  it('두 코어 모두 실행 대상이 아니고 알람도 없으면 0을 돌려주고 시계를 진행하지 않는다', () => {
    const { clock, rp2040 } = create();
    rp2040.cores[0].waiting = true;
    rp2040.cores[1].waiting = true;
    expect(rp2040.scheduler.executeNext(clock)).toBe(0);
    expect(clock.nanos).toBe(0);
  });

  it('두 코어 모두 실행 대상이 아니면 다음 알람까지 시계를 진행하고 건너뛴 명령 수를 더해 돌려준다', () => {
    const { clock, rp2040 } = create();
    rp2040.cores[0].waiting = true;
    rp2040.cores[1].waiting = true;
    let fired = 0;
    clock.createAlarm(() => fired++).schedule(800);
    // 800 ns는 8 ns 명령 100개 분량이다. 걸음 자체 1을 더한다
    expect(rp2040.scheduler.executeNext(clock)).toBe(101);
    expect(clock.nanos).toBe(800);
    expect(fired).toBe(1);
  });

  // 실제 시간 맞춤(Simulator.realtime)이 잠든 동안 실제 시각을 앞지르지 않게 하는 경계다.
  it('두 코어 모두 실행 대상이 아니고 다음 알람이 untilNanos보다 뒤면 시계를 untilNanos까지만 진행한다', () => {
    const { clock, rp2040 } = create();
    rp2040.cores[0].waiting = true;
    rp2040.cores[1].waiting = true;
    let fired = 0;
    clock.createAlarm(() => fired++).schedule(800);
    // 400 ns는 8 ns 명령 50개 분량이다. 걸음 자체 1을 더한다
    expect(rp2040.scheduler.executeNext(clock, 400)).toBe(51);
    expect(clock.nanos).toBe(400);
    expect(fired).toBe(0);
    // 알람보다 뒤의 untilNanos는 알람까지만 진행한다
    expect(rp2040.scheduler.executeNext(clock, 2000)).toBe(51);
    expect(clock.nanos).toBe(800);
    expect(fired).toBe(1);
  });

  it('두 코어 모두 실행 대상이 아니고 알람이 없어도 untilNanos가 있으면 그 시각까지 진행한다', () => {
    const { clock, rp2040 } = create();
    rp2040.cores[0].waiting = true;
    rp2040.cores[1].waiting = true;
    expect(rp2040.scheduler.executeNext(clock, 400)).toBe(51);
    expect(clock.nanos).toBe(400);
  });

  it('시계가 이미 untilNanos에 닿았으면 잠든 동안 0을 돌려주고 시계를 진행하지 않는다', () => {
    const { clock, rp2040 } = create();
    rp2040.cores[0].waiting = true;
    rp2040.cores[1].waiting = true;
    clock.createAlarm(() => {}).schedule(800);
    expect(rp2040.scheduler.executeNext(clock, 0)).toBe(0);
    expect(clock.nanos).toBe(0);
  });

  it.each(['step', 'stepAlone'] as const)(
    '%s는 코어 시각만 늘리고 시계는 진행하지 않는다',
    (method) => {
      const { clock, rp2040 } = create();
      holdCore1(rp2040);
      rp2040[method](rp2040.cores[0]);
      expect(rp2040.cores[0].PC).toBe(CODE[0] + 2);
      expect(clock.nanos).toBe(0);
    },
  );
});

describe('CoreScheduler 실행 가능 판정(isRunnable)', () => {
  type Setup = (rp2040: RP2040, index: 0 | 1) => void;
  const states: Array<[string, Setup]> = [
    [
      'WFI·WFE 대기',
      (rp2040, index) => {
        rp2040.cores[index].waiting = true;
      },
    ],
    [
      'lockup',
      (rp2040, index) => {
        rp2040.cores[index].lockedUp = true;
      },
    ],
    [
      '디버거 정지',
      (rp2040, index) => {
        rp2040.scheduler.setDebugHalted(rp2040.cores[index], true);
      },
    ],
  ];

  it.each([0, 1] as const)('core%i은 아무 상태도 걸리지 않으면 실행 대상이다', (index) => {
    const rp2040 = createRP2040();
    expect(rp2040.scheduler.isRunnable(rp2040.cores[index])).toBe(true);
  });

  for (const [name, setup] of states) {
    it.each([0, 1] as const)(
      `${name} 상태인 core%i은 실행 대상이 아니고 다른 코어는 영향이 없다`,
      (index) => {
        const rp2040 = createRP2040();
        setup(rp2040, index);
        expect(rp2040.scheduler.isRunnable(rp2040.cores[index])).toBe(false);
        expect(rp2040.scheduler.isRunnable(rp2040.cores[1 - index])).toBe(true);
      },
    );
  }

  it('PSM이 잡은 core1만 실행 대상이 아니고 core0은 영향이 없다', () => {
    const rp2040 = createRP2040();
    holdCore1(rp2040);
    expect(rp2040.scheduler.isRunnable(rp2040.cores[0])).toBe(true);
    expect(rp2040.scheduler.isRunnable(rp2040.cores[1])).toBe(false);
  });

  it('chip dormant는 isRunnable이 보지 않고 부르는 쪽이 본다', () => {
    const rp2040 = createRP2040();
    rp2040.core.dormant = true;
    expect(rp2040.scheduler.isRunnable(rp2040.cores[0])).toBe(true);
  });
});

describe('CoreScheduler 디버거 정지 판정(debugPaused)', () => {
  it.each([
    [false, false, false, false, false],
    [true, true, false, false, false],
    [true, true, true, false, true],
    [true, true, false, true, true],
    [true, false, false, true, false],
    [false, true, true, false, false],
    [false, true, false, true, true],
  ])(
    'PAUSE 비트 %s·%s일 때 정지 core0=%s core1=%s이면 %s다',
    (pause0, pause1, halted0, halted1, expected) => {
      const rp2040 = createRP2040();
      rp2040.scheduler.setDebugHalted(rp2040.cores[0], halted0);
      rp2040.scheduler.setDebugHalted(rp2040.cores[1], halted1);
      expect(rp2040.scheduler.debugPaused(pause0, pause1)).toBe(expected);
    },
  );
});
