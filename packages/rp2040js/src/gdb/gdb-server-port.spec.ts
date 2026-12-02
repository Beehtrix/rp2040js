import { describe, expect, it } from 'vitest';
import type { CortexM0Core } from '../cortex-m0-core.js';
import type { BreakpointListener, DebugPort } from '../debug-control.js';
import { GDBConnection } from './gdb-connection.js';
import { GDBServer } from './gdb-server.js';
import { gdbMessage } from './gdb-utils.js';

/** 칩 없이 서버가 `DebugPort`에 어떤 호출을 하는지만 보는 가짜 */
function createFakePort() {
  const calls: string[] = [];
  const cores = [0, 1].map(
    (index) =>
      ({
        index,
        registers: new Uint32Array(17),
        xPSR: 0x01000000 + index,
      }) as unknown as CortexM0Core,
  );
  const halted = [false, false];
  const state = {
    listener: undefined as BreakpointListener | undefined,
    attachCount: 0,
    detachCount: 0,
    stepResult: undefined as CortexM0Core | undefined,
    memory: new Uint8Array(0),
  };
  const port: DebugPort = {
    cores,
    isHalted: (core) => halted[core.index],
    setHalted(core, value) {
      halted[core.index] = value;
      calls.push(`halt:${core.index}:${value}`);
    },
    step(core, alone) {
      calls.push(`step:${core.index}:${alone ? 'alone' : 'together'}`);
      return state.stepResult;
    },
    attach(listener) {
      state.listener = listener;
      state.attachCount++;
      return () => {
        state.listener = undefined;
        state.detachCount++;
      };
    },
    readMemory(core, address, length) {
      calls.push(`read:${core.index}:${address.toString(16)}:${length}`);
      return state.memory.slice(0, length);
    },
    writeMemory(core, address, data) {
      calls.push(`write:${core.index}:${address.toString(16)}:${Array.from(data).join(',')}`);
    },
  };
  const target = {
    executing: false,
    debug: port,
    execute() {
      calls.push('execute');
    },
    stop() {
      calls.push('stop');
    },
  };
  const server = new GDBServer(target);
  const replies: string[] = [];
  const connection = new GDBConnection(server, (reply) => replies.push(reply));
  replies.length = 0;
  calls.length = 0;
  return { server, connection, calls, cores, halted, state, replies };
}

describe('GDBServer가 DebugPort에 하는 호출', () => {
  it('vCont;s:2;c는 core1을 다른 코어와 함께 단계 실행한다', () => {
    const { server, calls } = createFakePort();
    server.processGDBMessage('vCont;s:2;c');
    expect(calls).toContain('step:1:together');
  });

  it('vCont;s:2는 core1만 단계 실행한다', () => {
    const { server, calls } = createFakePort();
    server.processGDBMessage('vCont;s:2');
    expect(calls).toContain('step:1:alone');
  });

  it('스레드를 적지 않은 vCont;s는 정지한 스레드를 다른 코어와 함께 단계 실행한다', () => {
    const { server, calls } = createFakePort();
    server.processGDBMessage('vCont;s');
    expect(calls).toContain('step:0:together');
  });

  it('단계 실행 전에 앞선 vCont;c:N의 멈춤 표시를 모두 푼다', () => {
    const { server, calls, halted } = createFakePort();
    halted[0] = true;
    server.processGDBMessage('vCont;s:2');
    expect(calls.slice(0, 2)).toEqual(['halt:0:false', 'halt:1:false']);
  });

  it('단계 실행 응답은 단계 실행한 코어의 레지스터와 스레드 번호를 담는다', () => {
    const { server } = createFakePort();
    const reply = server.processGDBMessage('vCont;s:2')!;
    expect(reply.startsWith('$T05')).toBe(true);
    expect(reply).toContain('thread:2;reason:trace;');
    expect(reply).toContain('10:01000001;');
  });

  it('단계 실행 중 다른 코어가 BKPT를 실행하면 그 스레드의 정지로 답한다', () => {
    const { server, state, cores } = createFakePort();
    state.stepResult = cores[1];
    expect(server.processGDBMessage('vCont;s:1;c')).toBe(gdbMessage('T05thread:2;'));
    expect(server.processGDBMessage('qC')).toBe(gdbMessage('QC2'));
  });

  it('vCont;c:2는 core0을 멈추고 core1을 풀고 실행을 시작한다', () => {
    const { server, calls } = createFakePort();
    expect(server.processGDBMessage('vCont;c:2')).toBeUndefined();
    expect(calls).toEqual(['halt:0:true', 'halt:1:false', 'execute']);
  });

  it('Hc2 뒤의 c는 core1만 실행한다', () => {
    const { server, calls } = createFakePort();
    server.processGDBMessage('Hc2');
    server.processGDBMessage('c');
    expect(calls).toEqual(['halt:0:true', 'halt:1:false', 'execute']);
  });

  it('Hc2 뒤의 s는 core1만 혼자 단계 실행한다', () => {
    const { server, calls } = createFakePort();
    server.processGDBMessage('Hc2');
    server.processGDBMessage('s');
    expect(calls).toContain('step:1:alone');
  });

  it('없는 스레드를 계속하라고 하면 칩을 건드리지 않는다', () => {
    const { server, calls } = createFakePort();
    expect(server.processGDBMessage('vCont;c:3')).toBe(gdbMessage('E01'));
    expect(calls).toEqual([]);
  });

  it('Hg2 뒤의 레지스터 읽기는 core1 레지스터를 쓴다', () => {
    const { server, cores } = createFakePort();
    cores[1].registers[0] = 0x22222222;
    server.processGDBMessage('Hg2');
    expect(server.processGDBMessage('p0')).toBe(gdbMessage('22222222'));
  });

  it('m은 고른 코어의 관점으로 메모리를 읽어 16진수로 답한다', () => {
    const { server, calls, state } = createFakePort();
    state.memory = Uint8Array.from([0x12, 0xab, 0x00]);
    server.processGDBMessage('Hg2');
    expect(server.processGDBMessage('m20000000,3')).toBe(gdbMessage('12ab00'));
    expect(calls).toEqual(['read:1:20000000:3']);
  });

  it('M은 고른 코어의 관점으로 메모리를 쓴다', () => {
    const { server, calls } = createFakePort();
    server.processGDBMessage('Hg2');
    expect(server.processGDBMessage('M20000000,3:12ab00')).toBe(gdbMessage('OK'));
    expect(calls).toEqual(['write:1:20000000:18,171,0']);
  });
});

describe('GDBServer의 BKPT 알림 붙이기', () => {
  it('첫 연결에서 한 번 붙이고 마지막 연결을 끊을 때 뗀다', () => {
    const { server, connection, state } = createFakePort();
    expect(state.attachCount).toBe(1);
    const second = new GDBConnection(server, () => {});
    expect(state.attachCount).toBe(1);
    server.removeConnection(connection);
    expect(state.detachCount).toBe(0);
    server.removeConnection(second);
    expect(state.detachCount).toBe(1);
    new GDBConnection(server, () => {});
    expect(state.attachCount).toBe(2);
  });

  it('BKPT 알림이 오면 실행을 멈추고 그 코어의 스레드로 정지를 알린다', () => {
    const { calls, cores, state, replies, server } = createFakePort();
    state.listener!(cores[1]);
    expect(calls).toEqual(['stop']);
    expect(replies).toEqual([gdbMessage('T05thread:2;')]);
    expect(server.processGDBMessage('qC')).toBe(gdbMessage('QC2'));
  });

  it('마지막 연결을 끊으면 멈춤 표시를 모두 푼다', () => {
    const { server, connection, calls } = createFakePort();
    server.removeConnection(connection);
    expect(calls).toEqual(['halt:0:false', 'halt:1:false']);
  });
});

describe('GDBServer Ctrl-C 정지', () => {
  it('마지막으로 정지한 스레드를 디버거가 멈춰 두었으면 실행 중이던 스레드로 알린다', () => {
    const { server, halted } = createFakePort();
    halted[0] = true;
    expect(server.interruptStopReply()).toBe('T02thread:2;');
  });
});
