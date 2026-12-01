import { describe, expect, it } from 'vitest';
import { RP2040 } from '../rp2040.js';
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
