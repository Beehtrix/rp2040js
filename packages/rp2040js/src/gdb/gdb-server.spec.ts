import { describe, expect, it, vi } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';
import { Simulator } from '../simulator.js';
import { GDBConnection } from './gdb-connection.js';
import { GDBServer } from './gdb-server.js';
import { gdbChecksum, gdbMessage } from './gdb-utils.js';

const VTOR = 0xe000ed08;
const WATCHDOG_SCRATCH0 = 0x4005800c;

function createServer() {
  const rp2040 = new RP2040();
  const server = new GDBServer({
    executing: false,
    debug: rp2040.debug,
    execute() {},
    stop() {},
  });
  return { rp2040, server };
}

describe('GDBServer 메모리 쓰기(M)', () => {
  it('정렬된 4바이트는 32비트 쓰기 하나로 보내 PPB 레지스터에 반영한다', () => {
    const { rp2040, server } = createServer();
    expect(server.processGDBMessage('Me000ed08,4:00000420')).toBe(gdbMessage('OK'));
    expect(rp2040.readUint32(VTOR)).toBe(0x20040000);
  });

  it('정렬된 4바이트는 주변장치에 워드 값 그대로 쓴다', () => {
    const { rp2040, server } = createServer();
    server.processGDBMessage('M4005800c,4:78563412');
    expect(rp2040.readUint32(WATCHDOG_SCRATCH0)).toBe(0x12345678);
  });

  it('정렬되지 않은 앞뒤 바이트는 8비트로 쓰고 가운데 워드는 32비트로 쓴다', () => {
    const { rp2040, server } = createServer();
    rp2040.writeUint32(0x20000000, 0);
    rp2040.writeUint32(0x20000004, 0);
    rp2040.writeUint32(0x20000008, 0);
    server.processGDBMessage('M20000003,6:aabbccddeeff');
    expect(rp2040.readUint32(0x20000000)).toBe(0xaa000000);
    expect(rp2040.readUint32(0x20000004)).toBe(0xeeddccbb);
    expect(rp2040.readUint32(0x20000008)).toBe(0x000000ff);
  });
});

// 디버거의 flash 쓰기는 하드웨어와 다른 편의 기능이다. M 패킷은 0x10 창의 flash 배열에 직접 쓴다.
describe('GDBServer 메모리 쓰기(M): flash', () => {
  it('flash 주소에 쓰면 flash 배열이 바뀌고 읽기·명령 페치가 새 값을 본다', () => {
    const { rp2040, server } = createServer();
    expect(server.processGDBMessage('M10000200,4:55200020')).toBe(gdbMessage('OK'));
    expect(rp2040.flashView.getUint32(0x200, true)).toBe(0x20002055);
    expect(server.processGDBMessage('m10000200,4')).toBe(gdbMessage('55200020'));
    rp2040.core.PC = 0x10000200;
    rp2040.step(); // MOVS r0, #0x55
    expect(rp2040.core.registers[0]).toBe(0x55);
    expect(rp2040.busFaults).toBe(0);
  });
});

describe('GDBServer 정지', () => {
  it('core1의 BKPT는 core1 PC만 되돌린다', () => {
    const { rp2040, server } = createServer();
    let breaks = 0;
    server.addConnection({
      onBreakpoint() {
        breaks++;
      },
    } as unknown as GDBConnection);
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20001000, 0xbe00); // BKPT
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    core1.executeInstruction();
    expect(core1.PC).toBe(0x20001000);
    expect(core0.PC).toBe(0x20000000);
    expect(breaks).toBe(1);
  });

  it('vCont;s 중에 BKPT를 실행해도 정지 응답은 단계 실행 응답 하나다', () => {
    const { rp2040, server } = createServer();
    let breaks = 0;
    server.addConnection({
      onBreakpoint() {
        breaks++;
      },
    } as unknown as GDBConnection);
    // 가짜 bootrom을 실으면 core1이 잡혀 있지 않다
    const rom = new Uint32Array(64);
    rom[0] = 0x20041000;
    rom[1] = 0x101;
    rp2040.loadBootrom(rom);
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, 0xbf00); // NOP
    rp2040.writeUint16(0x20001000, 0xbe00); // BKPT
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    // core0이 앞서 있어 core1 차례가 먼저 온다
    rp2040.scheduler.aheadNanos[0] = 8;
    const reply = server.processGDBMessage('vCont;s');
    expect(reply?.startsWith('$T05')).toBe(true);
    expect(breaks).toBe(0);
    expect(core1.PC).toBe(0x20001000);
    expect(core0.PC).toBe(0x20000002);
  });
});

/** 가짜 bootrom을 실어 core1을 실행 대상으로 만든다. 두 코어는 NOP과 BKPT를 실행할 수 있다. */
function createDualCoreServer() {
  const { rp2040, server } = createServer();
  const rom = new Uint32Array(64);
  rom[0] = 0x20041000;
  rom[1] = 0x101;
  rp2040.loadBootrom(rom);
  const replies: string[] = [];
  new GDBConnection(server, (reply) => replies.push(reply));
  replies.length = 0;
  return { rp2040, server, replies };
}

const NOP = 0xbf00;
const BKPT = 0xbe00;
const SIO_CPUID = 0xd0000000;

describe('GDBServer 스레드(코어)', () => {
  it('스레드 목록은 core0을 1, core1을 2로 알린다', () => {
    const { server } = createDualCoreServer();
    expect(server.processGDBMessage('qfThreadInfo')).toBe(gdbMessage('m1,2'));
    expect(server.processGDBMessage('qsThreadInfo')).toBe(gdbMessage('l'));
    expect(server.processGDBMessage('T2')).toBe(gdbMessage('OK'));
    expect(server.processGDBMessage('T3')).toBe(gdbMessage('E01'));
  });

  it('Hg2 뒤의 레지스터 읽기와 쓰기는 core1 레지스터를 쓴다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    core0.registers[0] = 0x11111111;
    core1.registers[0] = 0x22222222;
    expect(server.processGDBMessage('Hg2')).toBe(gdbMessage('OK'));
    expect(server.processGDBMessage('p0')).toBe(gdbMessage('22222222'));
    expect(server.processGDBMessage('g')?.slice(1, 9)).toBe('22222222');
    server.processGDBMessage('P1=78563412');
    expect(core1.registers[1]).toBe(0x12345678);
    expect(core0.registers[1]).not.toBe(0x12345678);
    expect(server.processGDBMessage('Hg1')).toBe(gdbMessage('OK'));
    expect(server.processGDBMessage('p0')).toBe(gdbMessage('11111111'));
  });

  it('없는 스레드를 고르면 오류로 답하고 선택을 바꾸지 않는다', () => {
    const { rp2040, server } = createDualCoreServer();
    rp2040.cores[1].registers[0] = 0x22222222;
    server.processGDBMessage('Hg2');
    expect(server.processGDBMessage('Hg3')).toBe(gdbMessage('E01'));
    expect(server.processGDBMessage('p0')).toBe(gdbMessage('22222222'));
  });

  it('Hg2 뒤의 메모리 읽기는 core1 관점으로 SIO를 읽는다', () => {
    const { server } = createDualCoreServer();
    expect(server.processGDBMessage(`m${SIO_CPUID.toString(16)},4`)).toBe(gdbMessage('00000000'));
    server.processGDBMessage('Hg2');
    expect(server.processGDBMessage(`m${SIO_CPUID.toString(16)},4`)).toBe(gdbMessage('01000000'));
  });

  it('core1의 BKPT 정지는 스레드 2로 알리고 Hg0 레지스터는 core1 것이다', () => {
    const { rp2040, server, replies } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20001000, BKPT);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    core1.executeInstruction();
    expect(replies).toEqual([gdbMessage('T05thread:2;')]);
    expect(server.processGDBMessage('?')).toBe(gdbMessage('T05thread:2;'));
    expect(server.processGDBMessage('qC')).toBe(gdbMessage('QC2'));
    server.processGDBMessage('Hg0');
    expect(server.processGDBMessage('pf')).toBe(gdbMessage('00100020'));
  });

  it('처음 정지 상태는 스레드 1이다', () => {
    const { server } = createDualCoreServer();
    expect(server.processGDBMessage('?')).toBe(gdbMessage('T05thread:1;'));
    expect(server.processGDBMessage('qC')).toBe(gdbMessage('QC1'));
  });

  it('vCont;s:2;c는 core1을 한 명령 진행하고 core1 레지스터로 단계 응답을 낸다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, NOP);
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    // core1이 반 명령만큼 앞서 있어 core0이 한 번 실행한 뒤 core1 차례가 온다
    rp2040.scheduler.aheadNanos[1] = 4;
    const reply = server.processGDBMessage('vCont;s:2;c');
    expect(core1.PC).toBe(0x20001002);
    expect(core0.PC).toBe(0x20000002);
    expect(reply).toContain('0f:02100020;');
    expect(reply).toContain('thread:2;reason:trace;');
    expect(server.processGDBMessage('qC')).toBe(gdbMessage('QC2'));
  });

  it('스레드를 적지 않은 vCont;s는 마지막으로 정지한 스레드를 단계 실행한다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20001000, BKPT);
    core1.PC = 0x20001000;
    core1.executeInstruction();
    rp2040.writeUint16(0x20001000, NOP);
    rp2040.writeUint16(0x20000000, NOP);
    core0.PC = 0x20000000;
    const reply = server.processGDBMessage('vCont;s');
    expect(core1.PC).toBe(0x20001002);
    expect(reply).toContain('thread:2;reason:trace;');
  });

  it('vCont;s:2;c 중 core0이 BKPT를 실행하면 스레드 1의 정지로 알린다', () => {
    const { rp2040, server, replies } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, BKPT);
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    // core1이 앞서 있어 core0 차례가 먼저 온다
    rp2040.scheduler.aheadNanos[1] = 8;
    const reply = server.processGDBMessage('vCont;s:2;c');
    expect(core0.PC).toBe(0x20000000);
    expect(reply).toContain('thread:1;');
    expect(reply).not.toContain('reason:trace');
    expect(replies).toEqual([]);
    expect(server.processGDBMessage('qC')).toBe(gdbMessage('QC1'));
  });

  it('vCont;s:2는 core1만 실행하고 core0은 멈춰 둔다', () => {
    const { rp2040, server, replies } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, BKPT);
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    // core1이 앞서 있어도 core0은 실행하지 않는다
    rp2040.scheduler.aheadNanos[1] = 8;
    const reply = server.processGDBMessage('vCont;s:2');
    expect(core1.PC).toBe(0x20001002);
    expect(core0.PC).toBe(0x20000000);
    expect(reply).toContain('thread:2;reason:trace;');
    expect(replies).toEqual([]);
  });

  it('vCont;c:2;s:1은 core0을 단계 실행하면서 core1도 함께 진행한다', () => {
    // LLDB는 계속할 스레드를 번호로 적고 단계 실행 액션을 뒤에 붙인다
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, NOP);
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    // core0이 앞서 있어 core1 차례가 먼저 온다
    rp2040.scheduler.aheadNanos[0] = 4;
    const reply = server.processGDBMessage('vCont;c:2;s:1');
    expect(core1.PC).toBe(0x20001002);
    expect(core0.PC).toBe(0x20000002);
    expect(reply).toContain('thread:1;reason:trace;');
  });

  it('Hc2 뒤의 c는 core1만 실행하고 Hc-1 뒤의 c는 두 코어를 실행한다', () => {
    const { rp2040, server } = createDualCoreServer();
    expect(server.processGDBMessage('Hc2')).toBe(gdbMessage('OK'));
    server.processGDBMessage('c');
    expect(rp2040.scheduler.debugHalted).toEqual([true, false]);
    server.processGDBMessage('Hc-1');
    server.processGDBMessage('c');
    expect(rp2040.scheduler.debugHalted).toEqual([false, false]);
  });

  it('vCont;c:02;s:2처럼 단계 실행 대상만 계속하라고 하면 그 코어만 진행한다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, NOP);
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    rp2040.scheduler.aheadNanos[1] = 8;
    server.processGDBMessage('vCont;c:02;s:2');
    expect(core1.PC).toBe(0x20001002);
    expect(core0.PC).toBe(0x20000000);
  });

  it('Hc2 뒤의 c addr는 core1의 PC를 바꾼다', () => {
    const { rp2040, server } = createDualCoreServer();
    server.processGDBMessage('Hc2');
    server.processGDBMessage('c20001010');
    expect(rp2040.cores[1].PC).toBe(0x20001010);
    expect(rp2040.cores[0].PC).not.toBe(0x20001010);
  });

  it('Hc2 뒤의 s는 core1만 단계 실행한다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, NOP);
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    rp2040.scheduler.aheadNanos[1] = 8;
    server.processGDBMessage('Hc2');
    const reply = server.processGDBMessage('s');
    expect(core1.PC).toBe(0x20001002);
    expect(core0.PC).toBe(0x20000000);
    expect(reply).toContain('thread:2;reason:trace;');
  });

  it('Hc0 뒤의 s는 정지한 스레드를 단계 실행하고 다른 코어도 함께 진행한다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, NOP);
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    rp2040.scheduler.aheadNanos[0] = 4;
    server.processGDBMessage('Hc0');
    const reply = server.processGDBMessage('s');
    expect(core0.PC).toBe(0x20000002);
    expect(core1.PC).toBe(0x20001002);
    expect(reply).toContain('thread:1;reason:trace;');
  });

  it('vCont;S05:2;c는 신호를 무시하고 core1을 단계 실행한다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, NOP);
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    const reply = server.processGDBMessage('vCont;S05:2;c');
    expect(core1.PC).toBe(0x20001002);
    expect(reply).toContain('thread:2;reason:trace;');
  });

  it('Hg1을 고른 뒤에도 core1의 정지 알림 뒤 레지스터 읽기는 core1 것이다', () => {
    // GDB는 thread:N 정지 응답을 받으면 서버의 현재 스레드가 N이 됐다고 보고 Hg를 다시 보내지 않는다
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20001000, BKPT);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    server.processGDBMessage('Hg1');
    core1.executeInstruction();
    expect(server.processGDBMessage('pf')).toBe(gdbMessage('00100020'));
  });

  it('Hg1을 고른 뒤에도 vCont;s:2 단계 응답 뒤 레지스터 읽기는 core1 것이다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20001000, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    server.processGDBMessage('Hg1');
    server.processGDBMessage('vCont;s:2');
    expect(server.processGDBMessage('pf')).toBe(gdbMessage('02100020'));
  });

  it('Ctrl-C 정지는 마지막으로 정지한 스레드를 알리고 레지스터 읽기도 그 코어로 맞춘다', () => {
    const { rp2040, server, replies } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20001000, BKPT);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    core1.executeInstruction();
    server.processGDBMessage('Hg1');
    replies.length = 0;
    const connection = new GDBConnection(server, (reply) => replies.push(reply));
    replies.length = 0;
    connection.feedData('\x03');
    expect(replies).toEqual([gdbMessage('T02thread:2;')]);
    expect(server.processGDBMessage('pf')).toBe(gdbMessage('00100020'));
  });

  it('core1의 중단점은 지우고 단계 실행한 뒤 다시 넣으면 건너뛴다', () => {
    const { rp2040, server } = createDualCoreServer();
    const [core0, core1] = rp2040.cores;
    rp2040.writeUint16(0x20000000, NOP);
    rp2040.writeUint16(0x20001000, BKPT);
    rp2040.writeUint16(0x20001002, NOP);
    core0.PC = 0x20000000;
    core1.PC = 0x20001000;
    core1.executeInstruction();
    // GDB가 중단점을 지우고(원래 명령 NOP) 정지한 스레드를 단계 실행한다
    server.processGDBMessage('M20001000,2:00bf');
    server.processGDBMessage('vCont;s:2');
    expect(core1.PC).toBe(0x20001002);
  });
});

describe('GDBServer 계속 실행(c)', () => {
  function createRunServer() {
    const rp2040 = new RP2040();
    const target = {
      executing: false,
      debug: rp2040.debug,
      execute() {
        target.executing = true;
      },
      stop() {
        target.executing = false;
      },
    };
    const server = new GDBServer(target);
    const replies: string[] = [];
    const connection = new GDBConnection(server, (reply) => replies.push(reply));
    replies.length = 0;
    return { rp2040, target, server, connection, replies };
  }

  it('c는 바로 답하지 않고 실행을 시작한 뒤 정지할 때 정지 응답 하나만 보낸다', () => {
    const { rp2040, target, connection, replies } = createRunServer();
    const [core0] = rp2040.cores;
    rp2040.writeUint16(0x20000000, BKPT);
    core0.PC = 0x20000000;
    connection.feedData(`$c#${gdbChecksum('c')}`);
    expect(replies).toEqual(['+']);
    expect(target.executing).toBe(true);
    core0.executeInstruction();
    expect(replies).toEqual(['+', gdbMessage('T05thread:1;')]);
  });

  it('주소를 붙인 c는 정지한 스레드의 PC를 그 주소로 바꾸고 실행한다', () => {
    const { rp2040, target, connection, replies } = createRunServer();
    connection.feedData(`$c20000010#${gdbChecksum('c20000010')}`);
    expect(replies).toEqual(['+']);
    expect(rp2040.cores[0].PC).toBe(0x20000010);
    expect(target.executing).toBe(true);
  });

  it('vCont;c:2는 core0을 멈춰 두고 바로 답하지 않은 채 실행을 시작한다', () => {
    const { rp2040, target, connection, replies } = createRunServer();
    connection.feedData(`$vCont;c:2#${gdbChecksum('vCont;c:2')}`);
    expect(replies).toEqual(['+']);
    expect(target.executing).toBe(true);
    expect(rp2040.scheduler.debugHalted).toEqual([true, false]);
  });

  it.each(['vCont;c', 'vCont;c:1;c:2', 'vCont;c:-1', 'c'])(
    '%s는 vCont;c:2로 멈춘 core0도 실행한다',
    (packet) => {
      const { rp2040, target, server } = createRunServer();
      server.processGDBMessage('vCont;c:2');
      target.stop();
      expect(server.processGDBMessage(packet)).toBeUndefined();
      expect(rp2040.scheduler.debugHalted).toEqual([false, false]);
    },
  );

  it('vCont;c:2 뒤의 단계 실행은 멈춤 표시를 풀고 그 코어만 진행한다', () => {
    const { rp2040, target, server } = createRunServer();
    rp2040.writeUint16(0x20000000, NOP);
    rp2040.cores[0].PC = 0x20000000;
    server.processGDBMessage('vCont;c:2');
    target.stop();
    server.processGDBMessage('vCont;s:1');
    expect(rp2040.scheduler.debugHalted).toEqual([false, false]);
    expect(rp2040.cores[0].PC).toBe(0x20000002);
  });

  it('없는 스레드를 계속 실행하라고 하면 오류로 답하고 실행하지 않는다', () => {
    const { rp2040, target, server } = createRunServer();
    expect(server.processGDBMessage('vCont;c:3')).toBe(gdbMessage('E01'));
    expect(target.executing).toBe(false);
    expect(rp2040.scheduler.debugHalted).toEqual([false, false]);
  });

  it('vCont;c:2로 core1만 실행하다 Ctrl-C로 멈추면 스레드 2의 정지로 알리고 레지스터도 core1 것이다', () => {
    const { rp2040, server, connection, replies } = createRunServer();
    rp2040.cores[1].registers[0] = 0x22222222;
    server.processGDBMessage('vCont;c:2');
    connection.feedData('\x03');
    expect(replies).toEqual([gdbMessage('T02thread:2;')]);
    expect(server.processGDBMessage('p0')).toBe(gdbMessage('22222222'));
  });

  it('Simulator에서 vCont;c:2는 core1만 실행해 core1의 BKPT에서 스레드 2로 정지한다', () => {
    const sim = new Simulator(new MockClock());
    const rom = new Uint32Array(64);
    rom[0] = 0x20041000;
    rom[1] = 0x101;
    sim.rp2040.loadBootrom(rom);
    const server = new GDBServer(sim);
    const replies: string[] = [];
    new GDBConnection(server, (reply) => replies.push(reply));
    replies.length = 0;
    const [core0, core1] = sim.rp2040.cores;
    sim.rp2040.writeUint16(0x20000000, NOP);
    core0.PC = 0x20000000;
    for (let i = 0; i < 4; i++) {
      sim.rp2040.writeUint16(0x20001000 + i * 2, NOP);
    }
    sim.rp2040.writeUint16(0x20001008, BKPT);
    core1.PC = 0x20001000;
    expect(server.processGDBMessage('vCont;c:2')).toBeUndefined();
    sim.stop();
    expect(replies).toEqual([gdbMessage('T05thread:2;')]);
    expect(core1.PC).toBe(0x20001008);
    expect(core0.PC).toBe(0x20000000);
    expect(core0.cycles).toBe(0);
  });

  it('마지막 연결이 끊기면 멈춤 표시를 푼다', () => {
    const { rp2040, server, connection } = createRunServer();
    server.processGDBMessage('vCont;c:2');
    server.removeConnection(connection);
    expect(rp2040.scheduler.debugHalted).toEqual([false, false]);
  });
});

describe('GDBServer 레지스터 쓰기(P)', () => {
  // ARMv6-M: SP의 비트 1:0은 항상 0이다(RES0). 인덱스 13은 r13(SP), 0x11은 MSP, 0x12는 PSP다.
  // 리틀 엔디언 16진수 03100020은 0x20001003이다.
  it('r13(SP)에 정렬되지 않은 값을 쓰면 하위 2비트를 0으로 읽는다', () => {
    const { rp2040, server } = createServer();
    expect(server.processGDBMessage('Pd=03100020')).toBe(gdbMessage('OK'));
    expect(rp2040.cores[0].SP).toBe(0x20001000);
  });

  it('현재 쓰지 않는 스택 포인터(PSP)에도 정렬되지 않은 값을 쓰면 하위 2비트를 0으로 읽는다', () => {
    const { rp2040, server } = createServer();
    expect(server.processGDBMessage('P12=03100020')).toBe(gdbMessage('OK'));
    expect(rp2040.cores[0].SPprocess).toBe(0x20001000);
    expect(server.processGDBMessage('p12')).toBe(gdbMessage('00100020'));
  });
});

describe('GDBServer 연결과 onBreak', () => {
  function createServerWithStop() {
    const rp2040 = new RP2040();
    const stop = vi.fn();
    const server = new GDBServer({ executing: false, debug: rp2040.debug, execute() {}, stop });
    return { rp2040, server, stop };
  }
  const connection = () => ({ onBreakpoint() {} }) as unknown as GDBConnection;

  it('마지막 연결을 끊으면 연결 전의 onBreak로 돌아간다', () => {
    const { rp2040, server, stop } = createServerWithStop();
    const original = vi.fn();
    rp2040.onBreak = original;
    const first = connection();
    const second = connection();
    server.addConnection(first);
    server.addConnection(second);
    expect(rp2040.onBreak).not.toBe(original);
    server.removeConnection(first);
    expect(rp2040.onBreak).not.toBe(original); // 연결이 남아 있으면 유지한다
    server.removeConnection(second);
    expect(rp2040.onBreak).toBe(original);
    rp2040.onBreak(0);
    expect(original).toHaveBeenCalledWith(0);
    expect(stop).not.toHaveBeenCalled();
  });

  it('연결을 끊고 다시 연결해도 처음 onBreak를 기억한다', () => {
    const { rp2040, server } = createServerWithStop();
    const original = vi.fn();
    rp2040.onBreak = original;
    const first = connection();
    server.addConnection(first);
    server.removeConnection(first);
    const second = connection();
    server.addConnection(second);
    server.removeConnection(second);
    expect(rp2040.onBreak).toBe(original);
  });
});
