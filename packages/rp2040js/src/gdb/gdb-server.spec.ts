import { describe, expect, it } from 'vitest';
import { RP2040 } from '../rp2040.js';
import { GDBConnection } from './gdb-connection.js';
import { GDBServer } from './gdb-server.js';
import { gdbMessage } from './gdb-utils.js';

const VTOR = 0xe000ed08;
const WATCHDOG_SCRATCH0 = 0x4005800c;

function createServer() {
  const rp2040 = new RP2040();
  const server = new GDBServer({
    executing: false,
    rp2040,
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
});
