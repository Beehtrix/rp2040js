// SYSCFG 레지스터 중 값이 코어 상태를 따르는 PROC_CONFIG를 RP2040 버스로 확인한다.
// 리셋값·쓰기 마스크는 register-conformance.spec.ts가 표로 확인한다. 근거: 데이터시트 표 364(PROC_CONFIG).
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const PROC_CONFIG = 0x40004008;
const PROC0_HALTED = 1 << 0;
const PROC1_HALTED = 1 << 1;

describe('SYSCFG PROC_CONFIG: 코어 정지 표시', () => {
  it('디버거가 코어 0을 멈추면 PROC0_HALTED가 1이고 풀면 0이다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.debug.setHalted(rp2040.cores[0], true);
    expect(rp2040.readUint32(PROC_CONFIG)).toBe(0x10000000 | PROC0_HALTED);
    rp2040.debug.setHalted(rp2040.cores[0], false);
    expect(rp2040.readUint32(PROC_CONFIG)).toBe(0x10000000);
  });

  it('디버거가 코어 1을 멈추면 PROC1_HALTED만 1이다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.debug.setHalted(rp2040.cores[1], true);
    expect(rp2040.readUint32(PROC_CONFIG)).toBe(0x10000000 | PROC1_HALTED);
  });

  it('쓰기로 정지 표시를 바꾸지 못하고 DAP_INSTID만 저장한다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(PROC_CONFIG, 0xffffffff);
    expect(rp2040.readUint32(PROC_CONFIG)).toBe(0xff000000);
    rp2040.debug.setHalted(rp2040.cores[0], true);
    rp2040.writeUint32(PROC_CONFIG, 0);
    expect(rp2040.readUint32(PROC_CONFIG)).toBe(PROC0_HALTED);
  });
});
