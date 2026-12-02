import { describe, expect, it, vi } from 'vitest';
import { ICSR_NMIPENDSET } from './nvic.js';
import { RP2040 } from './rp2040.js';
import { Simulator } from './simulator.js';
import {
  opcodeLDMIA,
  opcodeLDRH,
  opcodeLDRimm,
  opcodeLDRreg,
  opcodeLDRSH,
  opcodeMOVS,
  opcodeNOP,
  opcodeSTMIA,
  opcodeSTR,
  opcodeSTRH,
  opcodeSVC,
  opcodeUDF,
  opcodeUDF2,
} from './utils/assembler.js';

// HardFault는 벡터 3, 우선순위 -1이다(ARMv6-M ARM 예외 모델, RP2040 데이터시트 §2.4.3).
const EXC_NMI = 2;
const EXC_HARDFAULT = 3;
const EXC_SVCALL = 11;
const IRQ0_EXCEPTION = 16;
const NVIC_ISER = 0xe000e100;
const NVIC_IPR0 = 0xe000e400;
// CortexM0Core의 ExecutionMode.Mode_Handler 값. enum을 내보내지 않아 리터럴로 둔다
const MODE_HANDLER = 1;
const CODE = 0x20000000;
const VECTOR_TABLE = 0x20000100;
const HANDLER = 0x20000200;
const STACK_TOP = 0x20001000;
// 스택 프레임: r0-r3, r12, LR, ReturnAddress, xPSR 순서
const FRAME_RETURN_ADDRESS = 0x18;

/** core.reset()은 VTOR을 0으로 돌리므로 0번지(bootrom)에 같은 리셋·HardFault 벡터를 둔다. */
function useBootromVectors(rp2040: RP2040) {
  rp2040.bootrom[0] = STACK_TOP;
  rp2040.bootrom[1] = CODE | 1;
  rp2040.bootrom[EXC_HARDFAULT] = HANDLER | 1;
}

// 최소 코어: 코드 영역과 HardFault 벡터만 둔다
function createCore() {
  const rp2040 = new RP2040();
  const errors: string[] = [];
  rp2040.logger = {
    debug() {},
    info() {},
    warn() {},
    error: (_name: string, message: string) => errors.push(message),
  };
  const { core } = rp2040;
  core.VTOR = VECTOR_TABLE;
  rp2040.writeUint32(VECTOR_TABLE, STACK_TOP);
  rp2040.writeUint32(VECTOR_TABLE + 4, CODE | 1);
  rp2040.writeUint32(VECTOR_TABLE + EXC_HARDFAULT * 4, HANDLER | 1);
  core.PC = CODE;
  core.SP = STACK_TOP;
  return { rp2040, core, errors };
}

describe('HardFault 진입', () => {
  it('정의되지 않은 16비트 명령(0xb100)이 HardFault 벡터로 진입하고 ReturnAddress가 그 명령 주소다', () => {
    const { rp2040, core } = createCore();
    rp2040.writeUint16(CODE, 0xb100);
    rp2040.step();
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    // 벡터의 Thumb 비트(bit 0)는 PC에 남지 않는다
    expect(core.PC).toEqual(HANDLER);
    expect(core.SP).toEqual(STACK_TOP - 0x20);
    expect(rp2040.readUint32(core.SP + FRAME_RETURN_ADDRESS)).toEqual(CODE);
  });

  it('정의되지 않은 32비트 명령(0xe92d 0xe000)이 HardFault로 진입하고 ReturnAddress가 첫 하프워드 주소다', () => {
    const { rp2040, core } = createCore();
    rp2040.writeUint16(CODE, 0xe92d);
    rp2040.writeUint16(CODE + 2, 0xe000);
    rp2040.step();
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    expect(rp2040.readUint32(core.SP + FRAME_RETURN_ADDRESS)).toEqual(CODE);
  });

  it('UDF(T1)가 onBreak 대신 HardFault로 진입한다', () => {
    const { rp2040, core } = createCore();
    const onBreak = vi.fn();
    rp2040.onBreak = onBreak;
    rp2040.writeUint16(CODE, opcodeUDF(1));
    rp2040.step();
    expect(onBreak).not.toHaveBeenCalled();
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    expect(rp2040.readUint32(core.SP + FRAME_RETURN_ADDRESS)).toEqual(CODE);
  });

  it('UDF.W(T2)가 onBreak 대신 HardFault로 진입한다', () => {
    const { rp2040, core } = createCore();
    const onBreak = vi.fn();
    rp2040.onBreak = onBreak;
    rp2040.writeUint32(CODE, opcodeUDF2(0));
    rp2040.step();
    expect(onBreak).not.toHaveBeenCalled();
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    expect(rp2040.readUint32(core.SP + FRAME_RETURN_ADDRESS)).toEqual(CODE);
  });

  it('BKPT는 HardFault 없이 onBreak를 부른다', () => {
    const { rp2040, core } = createCore();
    const onBreak = vi.fn();
    rp2040.onBreak = onBreak;
    rp2040.writeUint16(CODE, 0xbe02); // BKPT #2
    rp2040.step();
    expect(onBreak).toHaveBeenCalledWith(2);
    expect(core.IPSR).toEqual(0);
  });

  it('PRIMASK가 1이어도 HardFault는 진입한다', () => {
    const { rp2040, core } = createCore();
    core.PM = true;
    rp2040.writeUint16(CODE, 0xb100);
    rp2040.step();
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
  });

  it('할당되지 않은 힌트(0xbf50)는 NOP이고 IT 인코딩(0xbf01)은 HardFault다', () => {
    const { rp2040, core } = createCore();
    rp2040.writeUint16(CODE, 0xbf50);
    rp2040.step();
    expect(core.IPSR).toEqual(0);
    expect(core.PC).toEqual(CODE + 2);
    rp2040.writeUint16(CODE + 2, 0xbf01);
    rp2040.step();
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    expect(rp2040.readUint32(core.SP + FRAME_RETURN_ADDRESS)).toEqual(CODE + 2);
  });
});

describe('lockup', () => {
  function enterLockup() {
    const created = createCore();
    const { rp2040 } = created;
    rp2040.writeUint16(CODE, 0xb100);
    // 핸들러도 정의되지 않은 명령이다
    rp2040.writeUint16(HANDLER, 0xb100);
    rp2040.step();
    rp2040.step();
    return created;
  }

  it('HardFault 처리 중 다시 fault가 나면 코어가 lockup으로 멈추고 오류를 남긴다', () => {
    const { core, errors } = enterLockup();
    expect(core.lockedUp).toBe(true);
    expect(core.PC).toEqual(HANDLER);
    expect(errors.some((message) => message.toLowerCase().includes('lockup'))).toBe(true);
  });

  it('lockup 중에는 step이 PC·스택을 바꾸지 않고 사이클만 센다', () => {
    const { rp2040, core } = enterLockup();
    const { PC, SP } = core;
    const cycles = core.cycles;
    rp2040.step();
    rp2040.step();
    expect(core.PC).toEqual(PC);
    expect(core.SP).toEqual(SP);
    expect(core.cycles).toBeGreaterThan(cycles);
  });

  it('lockup 중에는 인터럽트가 와도 예외로 진입하지 않는다', () => {
    const { rp2040, core } = enterLockup();
    core.nvic.enable(1);
    core.nvic.setLine(0, true);
    rp2040.step();
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    expect(core.PC).toEqual(HANDLER);
  });

  it('core.reset()은 lockup과 함께 Handler 상태(IPSR, 모드, PRIMASK)를 지워 다음 fault가 lockup이 아니다', () => {
    const { rp2040, core } = enterLockup();
    useBootromVectors(rp2040);
    core.PM = true;
    core.reset();
    expect(core.IPSR).toEqual(0);
    expect(core.PM).toBe(false);
    rp2040.writeUint16(CODE, 0xb100);
    rp2040.step();
    expect(core.lockedUp).toBe(false);
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    // 스레드 모드에서 진입했으므로 EXC_RETURN은 스레드·MSP 복귀 값이다
    expect(core.LR).toEqual(0xfffffff9);
  });

  it('인터럽트 진입이 lockup으로 끝난 step은 원래 명령을 실행하지 않는다', () => {
    const { rp2040, core } = createCore();
    core.SP = 0x30000100;
    rp2040.writeUint16(CODE, opcodeMOVS(1, 5));
    core.registers[1] = 0;
    core.nvic.enable(1);
    core.nvic.setLine(0, true);
    rp2040.step();
    expect(core.lockedUp).toBe(true);
    expect(core.registers[1]).toEqual(0);
  });

  it('HardFault 처리 중 NMI 진입의 스택 쓰기가 폴트를 내면 HardFault로 다시 들어가지 않고 lockup이다(§2.4.3.6.1)', () => {
    const { rp2040, core } = createCore();
    rp2040.writeUint32(VECTOR_TABLE + EXC_NMI * 4, HANDLER | 1);
    core.IPSR = EXC_HARDFAULT;
    core.currentMode = MODE_HANDLER;
    // NMI 프레임(SP-0x20)은 SRAM 끝(0x20042000)에 걸쳐 폴트가 나고, 그 아래 프레임은 SRAM 안이다
    core.SP = 0x20042010;
    core.nvic.writeIcsr(ICSR_NMIPENDSET);
    core.interruptsUpdated = true;
    rp2040.step();
    expect(core.lockedUp).toBe(true);
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
  });

  it('core.reset()이 lockup을 푼다', () => {
    const { rp2040, core } = enterLockup();
    useBootromVectors(rp2040);
    core.reset();
    expect(core.lockedUp).toBe(false);
    expect(core.PC).toEqual(CODE);
    rp2040.writeUint16(CODE, opcodeNOP());
    rp2040.step();
    expect(core.PC).toEqual(CODE + 2);
  });

  it('NMI 처리 중 fault도 lockup이다', () => {
    const { rp2040, core } = createCore();
    core.IPSR = 2; // NMI 핸들러 실행 중
    rp2040.writeUint16(CODE, 0xb100);
    rp2040.step();
    expect(core.lockedUp).toBe(true);
  });

  it('Simulator는 lockup 중에도 시계를 진행한다', () => {
    const sim = new Simulator();
    const { rp2040, clock } = sim;
    rp2040.logger = { debug() {}, info() {}, warn() {}, error() {} };
    rp2040.core.VTOR = VECTOR_TABLE;
    rp2040.writeUint32(VECTOR_TABLE + EXC_HARDFAULT * 4, HANDLER | 1);
    rp2040.writeUint16(CODE, 0xb100);
    rp2040.writeUint16(HANDLER, 0xb100);
    rp2040.core.PC = CODE;
    rp2040.core.SP = STACK_TOP;
    let alarmFired = false;
    clock
      .createAlarm(() => {
        alarmFired = true;
        sim.stop();
      })
      .schedule(1_000_000);
    sim.execute();
    expect(rp2040.core.lockedUp).toBe(true);
    expect(alarmFired).toBe(true);
    expect(clock.nanos).toBeGreaterThanOrEqual(1_000_000);
  });
});

// 받을 수 없는 SVC는 HardFault로 올린다. 데이터시트는 침묵하고 ARMv6-M ARM의 동기 예외 규칙을 따른 가정이다.
describe('SVC 승격', () => {
  const SVC = opcodeSVC(5);

  function createSvcCore() {
    const created = createCore();
    created.rp2040.writeUint32(VECTOR_TABLE + EXC_SVCALL * 4, HANDLER | 1);
    created.rp2040.writeUint32(VECTOR_TABLE + IRQ0_EXCEPTION * 4, HANDLER | 1);
    created.rp2040.writeUint16(CODE, SVC);
    return created;
  }

  function returnAddressOf({ rp2040, core }: ReturnType<typeof createCore>) {
    return rp2040.readUint32(core.SP + FRAME_RETURN_ADDRESS);
  }

  it('스레드 모드에서 PRIMASK가 0이면 SVCall을 pending으로 세운다', () => {
    const { rp2040, core } = createSvcCore();
    rp2040.step();
    expect(core.IPSR).toEqual(0);
    expect(core.PC).toEqual(CODE + 2);
    expect(core.nvic.isSystemPending(EXC_SVCALL)).toBe(true);
  });

  it('PRIMASK가 1이면 SVCall을 받을 수 없어 HardFault로 올리고 ReturnAddress가 SVC 주소다', () => {
    const created = createSvcCore();
    created.core.PM = true;
    created.rp2040.step();
    expect(created.core.IPSR).toEqual(EXC_HARDFAULT);
    expect(returnAddressOf(created)).toEqual(CODE);
    expect(created.core.nvic.isSystemPending(EXC_SVCALL)).toBe(false);
  });

  it('SVCall 처리기 안에서 SVC를 실행하면(같은 우선순위) HardFault로 올린다', () => {
    const created = createSvcCore();
    created.rp2040.writeUint16(HANDLER, SVC);
    created.rp2040.step(); // SVC로 SVCall을 pending
    created.rp2040.step(); // SVCall 진입 뒤 처리기의 SVC 실행
    expect(created.core.IPSR).toEqual(EXC_HARDFAULT);
    expect(returnAddressOf(created)).toEqual(HANDLER);
  });

  it('SVCall보다 우선순위가 높은 IRQ 처리기 안에서 SVC를 실행하면 HardFault로 올린다', () => {
    const created = createSvcCore();
    created.rp2040.writeUint16(HANDLER, SVC);
    created.core.nvic.shpr2 = 1 << 30; // SVCall 우선순위 1, IRQ0 우선순위 0
    created.rp2040.writeUint32(NVIC_ISER, 1);
    created.rp2040.setInterrupt(0, true);
    created.rp2040.step();
    expect(created.core.IPSR).toEqual(EXC_HARDFAULT);
    expect(returnAddressOf(created)).toEqual(HANDLER);
  });

  it('SVCall보다 우선순위가 낮은 IRQ 처리기 안에서 SVC를 실행하면 SVCall을 pending으로 세운다', () => {
    const created = createSvcCore();
    created.rp2040.writeUint16(HANDLER, SVC);
    created.rp2040.writeUint32(NVIC_ISER, 1);
    created.rp2040.writeUint32(NVIC_IPR0, 2 << 6); // IRQ0 우선순위 2, SVCall 우선순위 0
    created.rp2040.setInterrupt(0, true);
    created.rp2040.step();
    expect(created.core.IPSR).toEqual(IRQ0_EXCEPTION);
    expect(created.core.nvic.isSystemPending(EXC_SVCALL)).toBe(true);
  });

  it('HardFault 처리기 안에서 SVC를 실행하면 lockup이다', () => {
    const created = createSvcCore();
    created.rp2040.writeUint16(CODE, 0xb100); // 정의되지 않은 명령으로 HardFault에 들어간다
    created.rp2040.writeUint16(HANDLER, SVC);
    created.rp2040.step();
    created.rp2040.step();
    expect(created.core.lockedUp).toBe(true);
    expect(created.core.PC).toEqual(HANDLER);
    expect(created.errors.some((message) => message.toLowerCase().includes('lockup'))).toBe(true);
  });
});

describe('버스 폴트', () => {
  const r0 = 0;
  const r1 = 1;

  // r0에 주소를 넣고 CODE의 명령 하나를 실행한다
  function runWithAddress(address: number, opcode: number) {
    const created = createCore();
    created.rp2040.writeUint16(CODE, opcode);
    created.core.registers[r0] = address;
    created.rp2040.step();
    return created;
  }

  function expectHardFaultAt(
    { rp2040, core }: ReturnType<typeof createCore>,
    returnAddress: number,
  ) {
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    expect(rp2040.readUint32(core.SP + FRAME_RETURN_ADDRESS)).toEqual(returnAddress);
  }

  it('LDR이 미매핑 주소를 읽으면 HardFault로 진입하고 ReturnAddress가 LDR 주소다', () => {
    expectHardFaultAt(runWithAddress(0x30000000, opcodeLDRimm(r1, r0, 0)), CODE);
  });

  it('LDR이 부트 ROM 창(16KB) 밖을 읽으면 HardFault로 진입한다', () => {
    expectHardFaultAt(runWithAddress(0x00004000, opcodeLDRimm(r1, r0, 0)), CODE);
  });

  it('STR이 미매핑 주소에 쓰면 HardFault로 진입한다', () => {
    expectHardFaultAt(runWithAddress(0x30000000, opcodeSTR(r1, r0, 0)), CODE);
  });

  it('STR이 XIP 미러(0x11000000)에 쓰면 HardFault로 진입한다(§2.6.3.6 ERR_BADWRITE 리셋값 1)', () => {
    expectHardFaultAt(runWithAddress(0x11000000, opcodeSTR(r1, r0, 0)), CODE);
  });

  it('32비트 LDR·STR이 비정렬 주소에서 HardFault로 진입한다(§2.4.8 CCR.UNALIGN_TRP)', () => {
    expectHardFaultAt(runWithAddress(0x20000001, opcodeLDRimm(r1, r0, 0)), CODE);
    expectHardFaultAt(runWithAddress(0x20000002, opcodeSTR(r1, r0, 0)), CODE);
  });

  // 워드 안의 위치 1·2·3바이트. 하위 2비트 중 어느 쪽이 서든 비정렬이다
  const misalignments = [1, 2, 3].map((offset) => ({ offset }));

  it.each(misalignments)(
    '워드 시작에서 $offset 바이트 어긋난 STR은 내림 정렬한 워드를 포함해 메모리를 바꾸지 않는다',
    ({ offset }) => {
      const created = createCore();
      created.rp2040.writeUint16(CODE, opcodeSTR(r1, r0, 0));
      created.rp2040.writeUint32(0x20000800, 0x11223344);
      created.core.registers[r0] = 0x20000800 + offset;
      created.core.registers[r1] = 0xaaaabbbb;
      created.rp2040.step();
      expectHardFaultAt(created, CODE);
      expect(created.rp2040.readUint32(0x20000800)).toEqual(0x11223344);
    },
  );

  it.each(misalignments)(
    '워드 시작에서 $offset 바이트 어긋난 LDR은 Rt를 바꾸지 않는다',
    ({ offset }) => {
      const created = createCore();
      created.rp2040.writeUint16(CODE, opcodeLDRimm(r1, r0, 0));
      created.rp2040.writeUint32(0x20000800, 0x11223344);
      created.core.registers[r0] = 0x20000800 + offset;
      created.core.registers[r1] = 0xdeadbeef;
      created.rp2040.step();
      expectHardFaultAt(created, CODE);
      expect(created.core.registers[r1]).toEqual(0xdeadbeef);
    },
  );

  it.each(misalignments)(
    '레지스터 오프셋 LDR도 $offset 바이트 어긋나면 Rt를 바꾸지 않는다',
    ({ offset }) => {
      const created = createCore();
      created.rp2040.writeUint16(CODE, opcodeLDRreg(r1, r0, 2));
      created.rp2040.writeUint32(0x20000800, 0x11223344);
      created.core.registers[r0] = 0x20000800;
      created.core.registers[2] = offset;
      created.core.registers[r1] = 0xdeadbeef;
      created.rp2040.step();
      expectHardFaultAt(created, CODE);
      expect(created.core.registers[r1]).toEqual(0xdeadbeef);
    },
  );

  it.each(misalignments)(
    '워드 시작에서 $offset 바이트 어긋난 STMIA는 내림 정렬한 워드를 포함해 메모리를 바꾸지 않는다',
    ({ offset }) => {
      const created = createCore();
      created.rp2040.writeUint16(CODE, opcodeSTMIA(r0, 1 << r1));
      created.rp2040.writeUint32(0x20000800, 0x11223344);
      created.core.registers[r0] = 0x20000800 + offset;
      created.core.registers[r1] = 0xaaaabbbb;
      created.rp2040.step();
      expectHardFaultAt(created, CODE);
      expect(created.rp2040.readUint32(0x20000800)).toEqual(0x11223344);
    },
  );

  it.each(misalignments)(
    '워드 시작에서 $offset 바이트 어긋난 LDMIA는 HardFault로 진입하고 읽은 값으로 0을 둔다(내림 정렬한 워드를 쓰지 않는다)',
    ({ offset }) => {
      const created = createCore();
      created.rp2040.writeUint16(CODE, opcodeLDMIA(r0, 1 << r1));
      created.rp2040.writeUint32(0x20000800, 0x11223344);
      created.core.registers[r0] = 0x20000800 + offset;
      created.core.registers[r1] = 0xdeadbeef;
      created.rp2040.step();
      expectHardFaultAt(created, CODE);
      expect(created.core.registers[r1]).toEqual(0);
    },
  );

  it('비정렬 접근을 코어가 막아도 버스에 직접 한 비정렬 읽기는 내림 정렬한 워드를 읽는다(DMA·GDB용)', () => {
    const { rp2040 } = createCore();
    rp2040.writeUint32(0x20000800, 0x11223344);
    const faults = rp2040.busFaults;
    expect(rp2040.readUint32(0x20000802)).toEqual(0x11223344);
    expect(rp2040.busFaults).toEqual(faults + 1);
  });

  it('LDRH·LDRSH·STRH가 홀수 주소에 접근하면 HardFault로 진입하고 메모리를 바꾸지 않는다(ARMv6-M 비정렬 접근)', () => {
    expectHardFaultAt(runWithAddress(0x20000101, opcodeLDRH(r1, r0, 0)), CODE);
    // LDRSH는 레지스터 오프셋만 있다. 주소는 r0 + r2 = 0x20000101이다
    const signed = createCore();
    signed.rp2040.writeUint16(CODE, opcodeLDRSH(r1, r0, 2));
    signed.core.registers[r0] = 0x20000100;
    signed.core.registers[2] = 1;
    signed.rp2040.step();
    expectHardFaultAt(signed, CODE);
    const store = createCore();
    store.rp2040.writeUint16(CODE, opcodeSTRH(r1, r0, 0));
    store.rp2040.writeUint32(0x20000800, 0x11223344);
    store.core.registers[r0] = 0x20000801;
    store.core.registers[r1] = 0xaaaa;
    store.rp2040.step();
    expectHardFaultAt(store, CODE);
    expect(store.rp2040.readUint32(0x20000800)).toEqual(0x11223344);
  });

  it('홀수 주소의 LDRH·LDRSH는 Rt를 바꾸지 않는다(32비트 LDR과 같은 규칙)', () => {
    const halfword = createCore();
    halfword.rp2040.writeUint16(CODE, opcodeLDRH(r1, r0, 0));
    halfword.core.registers[r0] = 0x20000101;
    halfword.core.registers[r1] = 0xdeadbeef;
    halfword.rp2040.step();
    expectHardFaultAt(halfword, CODE);
    expect(halfword.core.registers[r1]).toEqual(0xdeadbeef);
    const signed = createCore();
    signed.rp2040.writeUint16(CODE, opcodeLDRSH(r1, r0, 2));
    signed.core.registers[r0] = 0x20000100;
    signed.core.registers[2] = 1;
    signed.core.registers[r1] = 0xdeadbeef;
    signed.rp2040.step();
    expectHardFaultAt(signed, CODE);
    expect(signed.core.registers[r1]).toEqual(0xdeadbeef);
  });

  it('LDRH·STRH가 짝수 주소(워드 중간 포함)에 접근하면 HardFault가 아니다', () => {
    expect(runWithAddress(0x20000102, opcodeLDRH(r1, r0, 0)).core.IPSR).toEqual(0);
    expect(runWithAddress(0x20000102, opcodeSTRH(r1, r0, 0)).core.IPSR).toEqual(0);
  });

  it('정렬된 SRAM 접근과 구현된 주변장치의 예약 레지스터 읽기는 HardFault가 아니다', () => {
    expect(runWithAddress(0x20000100, opcodeLDRimm(r1, r0, 0)).core.IPSR).toEqual(0);
    // TIMER(0x40054000) 창 안의 정의되지 않은 오프셋은 경고만 남긴다
    expect(runWithAddress(0x40054f00, opcodeLDRimm(r1, r0, 0)).core.IPSR).toEqual(0);
  });

  it('XIP_CTRL 레지스터(0x14000004) 접근은 HardFault가 아니다', () => {
    expect(runWithAddress(0x14000004, opcodeLDRimm(r1, r0, 0)).core.IPSR).toEqual(0);
    expect(runWithAddress(0x14000004, opcodeSTR(r1, r0, 0)).core.IPSR).toEqual(0);
  });

  it('rp2040의 직접 읽기·쓰기(DMA·GDB 경로)가 낸 폴트는 다음 명령을 폴트시키지 않는다', () => {
    const { rp2040, core } = createCore();
    rp2040.readUint32(0x30000000);
    rp2040.writeUint32(0x30000000, 1);
    rp2040.writeUint16(CODE, opcodeNOP());
    rp2040.step();
    expect(core.IPSR).toEqual(0);
    expect(core.PC).toEqual(CODE + 2);
  });

  it('HardFault 처리 중 버스 폴트가 나면 lockup이다', () => {
    const { rp2040, core } = createCore();
    rp2040.writeUint16(CODE, 0xb100);
    rp2040.writeUint16(HANDLER, opcodeLDRimm(r1, r0, 0));
    core.registers[r0] = 0x30000000;
    rp2040.step();
    // 진입 때 스택에 r0를 저장하고 핸들러가 r0를 그대로 쓴다
    core.registers[r0] = 0x30000000;
    rp2040.step();
    expect(core.lockedUp).toBe(true);
  });

  it('SP가 미매핑이면 HardFault 진입 중 스택 프레임 쓰기가 실패해 lockup이다', () => {
    const { rp2040, core } = createCore();
    core.SP = 0x30000100;
    rp2040.writeUint16(CODE, 0xb100);
    rp2040.step();
    expect(core.lockedUp).toBe(true);
  });

  it('인터럽트 진입 중 스택 프레임 쓰기가 실패하면 HardFault로 승격하고 같은 SP면 lockup이다', () => {
    const { rp2040, core } = createCore();
    core.SP = 0x30000100;
    rp2040.writeUint16(CODE, opcodeNOP());
    core.nvic.enable(1);
    core.nvic.setLine(0, true);
    rp2040.step();
    expect(core.lockedUp).toBe(true);
  });

  it('WFI를 깨운 인터럽트는 다음 명령 경계에서 받고 그 전에 DMA·GDB가 낸 폴트 때문에 승격되지 않는다', () => {
    const { rp2040, core } = createCore();
    rp2040.writeUint32(VECTOR_TABLE + 16 * 4, HANDLER | 1);
    rp2040.writeUint16(CODE, 0xbf30); // WFI
    rp2040.step();
    expect(core.waiting).toBe(true);
    rp2040.readUint32(0x30000000);
    core.nvic.enable(1);
    core.nvic.setLine(0, true);
    expect(core.waiting).toBe(false);
    // 깨운 인터럽트는 다음 명령 경계에서 받는다
    rp2040.step();
    expect(core.IPSR).toEqual(16);
  });

  it('인터럽트 벡터 읽기가 실패하면 HardFault로 승격한다', () => {
    const { rp2040, core } = createCore();
    // 벡터 16번(IRQ 0)이 SRAM 끝(0x20042000) 밖에 놓이도록 벡터 테이블을 SRAM 끝에 둔다
    const table = 0x20041fc0;
    core.VTOR = table;
    rp2040.writeUint32(table + EXC_HARDFAULT * 4, HANDLER | 1);
    rp2040.writeUint16(CODE, opcodeNOP());
    core.nvic.enable(1);
    core.nvic.setLine(0, true);
    rp2040.step();
    // 진입한 같은 step에서 핸들러의 첫 명령까지 실행하므로 PC는 비교하지 않는다
    expect(core.IPSR).toEqual(EXC_HARDFAULT);
    // 스택 프레임은 하나뿐이고 ReturnAddress는 인터럽트에 끊긴 명령 주소다
    expect(core.SP).toEqual(STACK_TOP - 0x20);
    expect(rp2040.readUint32(core.SP + FRAME_RETURN_ADDRESS)).toEqual(CODE);
    // 진입하지 못한 IRQ는 pending으로 남는다
    expect(core.nvic.pending & 1).toEqual(1);
  });
});
