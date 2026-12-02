// 코어 리셋과 예외 진입이 바꾸는 아키텍처 상태를 RP2040 버스로 확인한다.
// 근거: ARMv6-M ARM B1.5.5(TakeReset), B1.5.6(ExceptionEntry), 데이터시트 §2.4.8 M0PLUS 레지스터 리셋값.
import { describe, expect, it } from 'vitest';
import { holdCore1 } from '../test-utils/hold-core1.js';
import { MockClock } from './clock/mock-clock.js';
import { EXC_SYSTICK } from './nvic.js';
import { RP2040 } from './rp2040.js';
import { opcodeNOP } from './utils/assembler.js';

const ICSR = 0xe000ed04;
const VTOR = 0xe000ed08;
const SHPR2 = 0xe000ed1c;
const SHPR3 = 0xe000ed20;
const NVIC_ISER = 0xe000e100;
const NVIC_ISPR = 0xe000e200;
const NVIC_IPR1 = 0xe000e404;
const SYST_CSR = 0xe000e010;
const SYST_RVR = 0xe000e014;
const SYST_CVR = 0xe000e018;
const COUNTFLAG = 1 << 16;

// ICSR 비트(ARMv6-M)
const NMIPENDSET = (1 << 31) >>> 0;
const PENDSVSET = 1 << 28;
const PENDSTSET = 1 << 26;
const PENDSTCLR = 1 << 25;

const ROM_STACK = 0x20041000;
const ROM_RESET = 0x100;
const SRAM_TABLE = 0x20000100;
const CODE = 0x20000000;
const HANDLER = 0x20000200;
const IRQ = 5;
// mov r0, pc(상위 레지스터 MOV). PC를 읽으면 현재 명령 주소 + 4다.
const MOV_R0_PC = 0x4678;

/** 0번지(bootrom)와 SRAM에 서로 다른 벡터 테이블을 둔다. */
function createRP2040() {
  const rp2040 = new RP2040(new MockClock());
  const rom = new Uint32Array(16 + 32);
  rom[0] = ROM_STACK;
  rom[1] = ROM_RESET | 1;
  rp2040.loadBootrom(rom);
  // core1은 같은 가짜 벡터로 깨어나 step() 사이에 실행된다. 이 스펙은 core0만 본다.
  holdCore1(rp2040);
  rp2040.writeUint32(SRAM_TABLE, 0x20030000);
  rp2040.writeUint32(SRAM_TABLE + 4, HANDLER | 1);
  rp2040.writeUint32(SRAM_TABLE + (16 + IRQ) * 4, HANDLER | 1);
  rp2040.writeUint16(CODE, opcodeNOP());
  rp2040.writeUint16(HANDLER, opcodeNOP());
  return rp2040;
}

/** SysTick을 프로세서 클록·TICKINT로 켠다. RVR 100이면 10 µs 안에 여러 번 0까지 센다. */
function startSysTick(rp2040: RP2040) {
  rp2040.writeUint32(SYST_RVR, 100);
  rp2040.writeUint32(SYST_CVR, 0);
  rp2040.writeUint32(SYST_CSR, 0b111);
}

describe('core.reset()', () => {
  it('LR을 0xffffffff로 둔다(ARMv6-M은 UNKNOWN, ARMv7-M 값을 따른다)', () => {
    const rp2040 = createRP2040();
    rp2040.core.LR = 0x1000fbdf;
    rp2040.core.reset();
    expect(rp2040.core.LR).toBe(0xffffffff);
  });

  it('VTOR을 0으로 돌리고 0번지 벡터 테이블에서 SP·PC를 읽는다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    rp2040.writeUint32(VTOR, SRAM_TABLE);
    core.reset();
    expect(rp2040.readUint32(VTOR)).toBe(0);
    expect(core.SP).toBe(ROM_STACK);
    expect(core.PC).toBe(ROM_RESET);
  });

  it('NVIC enable·소프트웨어 pending·우선순위와 SHPR, ICSR pending을 지운다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    rp2040.writeUint32(NVIC_IPR1, 0xc0c0c0c0);
    rp2040.writeUint32(SHPR2, 0xc0000000);
    rp2040.writeUint32(SHPR3, 0xc0c00000);
    rp2040.writeUint32(ICSR, NMIPENDSET | PENDSVSET | PENDSTSET);
    core.nvic.pendSvCall();
    core.reset();
    expect(rp2040.readUint32(NVIC_ISER)).toBe(0);
    expect(rp2040.readUint32(NVIC_ISPR)).toBe(0);
    expect(rp2040.readUint32(NVIC_IPR1)).toBe(0);
    expect(rp2040.readUint32(SHPR2)).toBe(0);
    expect(rp2040.readUint32(SHPR3)).toBe(0);
    // pending 비트와 VECTPENDING·ISRPENDING이 모두 0이라 SVCall pending도 없다
    expect(rp2040.readUint32(ICSR)).toBe(0);
  });

  it('리셋 전에 enable·pending이던 IRQ를 리셋 뒤 받지 않는다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    core.reset();
    rp2040.step();
    expect(core.IPSR).toBe(0);
    expect(core.PC).toBe(ROM_RESET + 2);
  });

  it('TICKINT를 켜 둔 SysTick은 리셋 뒤 멈춰 알람을 남기지 않고 SYST_CSR가 COUNTFLAG까지 0이다', () => {
    const rp2040 = createRP2040();
    const clock = rp2040.clock as MockClock;
    startSysTick(rp2040);
    // 리셋 전에 0까지 세어 COUNTFLAG와 SysTick pending을 세운다
    clock.advance(10);
    expect(rp2040.core.nvic.isSystemPending(EXC_SYSTICK)).toBe(true);
    rp2040.core.reset();
    expect(clock.hasAlarm).toBe(false);
    const counter = rp2040.readUint32(SYST_CVR);
    clock.advance(10);
    // COUNTFLAG 리셋값도 0이다(표 89)
    expect(rp2040.readUint32(SYST_CSR)).toBe(0);
    expect(rp2040.readUint32(SYST_CVR)).toBe(counter);
    expect(rp2040.core.nvic.isSystemPending(EXC_SYSTICK)).toBe(false);
  });

  it('리셋 뒤 SysTick을 다시 켜면 RVR 주기마다 pending을 세운다', () => {
    const rp2040 = createRP2040();
    const clock = rp2040.clock as MockClock;
    startSysTick(rp2040);
    clock.advance(10);
    rp2040.core.reset();
    startSysTick(rp2040);
    clock.advance(10);
    expect(rp2040.core.nvic.isSystemPending(EXC_SYSTICK)).toBe(true);
    expect(rp2040.readUint32(SYST_CSR)).toBe(COUNTFLAG | 0b111);
    rp2040.writeUint32(ICSR, PENDSTCLR);
    clock.advance(10);
    expect(rp2040.core.nvic.isSystemPending(EXC_SYSTICK)).toBe(true);
  });

  it('high였다가 low로 내려간 IRQ 라인은 리셋 뒤 pending이 아니다', () => {
    const rp2040 = createRP2040();
    rp2040.setInterrupt(IRQ, true);
    rp2040.setInterrupt(IRQ, false);
    rp2040.core.reset();
    expect(rp2040.readUint32(NVIC_ISPR)).toBe(0);
  });

  it('주변장치가 high로 유지하는 IRQ 라인은 리셋 뒤에도 pending으로 남는다', () => {
    const rp2040 = createRP2040();
    rp2040.setInterrupt(IRQ, true);
    rp2040.core.reset();
    expect(rp2040.readUint32(NVIC_ISPR)).toBe(1 << IRQ);
  });
});

describe('예외 진입', () => {
  it('PC는 벡터의 bit 0(Thumb 비트)을 지운 주소라 처리기의 MOV r0, pc가 처리기 주소 + 4를 읽는다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    rp2040.writeUint16(HANDLER, MOV_R0_PC);
    rp2040.writeUint32(VTOR, SRAM_TABLE);
    core.SP = 0x20001000;
    core.PC = CODE;
    rp2040.writeUint32(NVIC_ISER, 1 << IRQ);
    rp2040.writeUint32(NVIC_ISPR, 1 << IRQ);
    // 첫 step이 예외로 진입하고 처리기 첫 명령을 실행한다
    rp2040.step();
    expect(core.IPSR).toBe(16 + IRQ);
    expect(core.registers[0]).toBe(HANDLER + 4);
    expect(core.PC).toBe(HANDLER + 2);
  });
});
