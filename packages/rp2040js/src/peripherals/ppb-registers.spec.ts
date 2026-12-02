// PPB(Cortex-M0+ 코어 레지스터)의 AIRCR·CCR·SHCSR·MPU와 VTOR·SHPR 쓰기 마스크를 RP2040 버스에서 확인한다.
// 근거: 데이터시트 §2.4.8 M0PLUS 레지스터 표 107(VTOR), 108(AIRCR), 110(CCR), 111·112(SHPR2·3), 113(SHCSR), 114~118(MPU),
// §2.4.2.9(NVIC가 코어만 리셋한다). AIRCR VECTKEY 읽기값 0xFA05는 ARMv6-M ARM B3.2.6이 근거이고, 데이터시트는 "Reads as Unknown"으로 침묵한다.
import { describe, expect, it } from 'vitest';
import { holdCore1 } from '../../test-utils/hold-core1.js';
import { MockClock } from '../clock/mock-clock.js';
import { ExecutionMode } from '../cortex-m0-core.js';
import { EXC_SVCALL } from '../nvic.js';
import { RP2040 } from '../rp2040.js';
import { opcodeNOP, opcodeSTR } from '../utils/assembler.js';

const VTOR = 0xe000ed08;
const AIRCR = 0xe000ed0c;
const CCR = 0xe000ed14;
const SHPR2 = 0xe000ed1c;
const SHPR3 = 0xe000ed20;
const SCR = 0xe000ed10;
const SHCSR = 0xe000ed24;
const MPU_TYPE = 0xe000ed90;
const MPU_CTRL = 0xe000ed94;
const MPU_RNR = 0xe000ed98;
const MPU_RBAR = 0xe000ed9c;
const MPU_RASR = 0xe000eda0;

const ROM_STACK = 0x20041000;
const ROM_RESET = 0x100;
const SRAM_TABLE = 0x20000100;
const CODE = 0x20000000;
const HANDLER = 0x20000200;

const KEY = 0x05fa0000;
const SYSRESETREQ = 1 << 2;
const VECTCLRACTIVE = 1 << 1;

function createRP2040() {
  const rp2040 = new RP2040(new MockClock());
  const rom = new Uint32Array(16 + 32);
  rom[0] = ROM_STACK;
  rom[1] = ROM_RESET | 1;
  rp2040.loadBootrom(rom);
  holdCore1(rp2040);
  rp2040.writeUint32(SRAM_TABLE, 0x20030000);
  rp2040.writeUint32(SRAM_TABLE + 4, HANDLER | 1);
  rp2040.writeUint32(SRAM_TABLE + 11 * 4, HANDLER | 1);
  rp2040.writeUint16(CODE, opcodeNOP());
  rp2040.writeUint16(HANDLER, opcodeNOP());
  return rp2040;
}

/** 코어 1의 PPB를 거쳐 접근한다. 버스는 접근하는 코어의 PPB를 고른다. */
function asCore1<T>(rp2040: RP2040, action: () => T) {
  const previous = rp2040.currentCore;
  rp2040.currentCore = rp2040.cores[1];
  try {
    return action();
  } finally {
    rp2040.currentCore = previous;
  }
}

describe('AIRCR 읽기', () => {
  it('리셋 직후 VECTKEYSTAT은 0xFA05이고 ENDIANESS와 나머지 비트는 0이다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(AIRCR)).toBe(0xfa050000);
  });

  it('SYSRESETREQ 없이 써도 상위 16비트는 0xFA05이고 ENDIANESS는 0으로 읽힌다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(AIRCR, KEY | 0x8000);
    expect(rp2040.readUint32(AIRCR)).toBe(0xfa050000);
  });
});

describe('AIRCR.SYSRESETREQ', () => {
  it('VECTKEY가 0x05FA이면 쓴 코어를 리셋한다(VTOR이 0으로 돌아오고 PC·SP가 부트롬 벡터가 된다)', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(VTOR, SRAM_TABLE);
    rp2040.writeUint32(AIRCR, KEY | SYSRESETREQ);
    expect(rp2040.readUint32(VTOR)).toBe(0);
    expect(rp2040.core.SP).toBe(ROM_STACK);
    expect(rp2040.core.PC).toBe(ROM_RESET);
  });

  it.each([
    { title: '키가 없으면', value: SYSRESETREQ },
    { title: '키가 틀리면', value: 0x12340000 | SYSRESETREQ },
    { title: '읽기 값(0xFA05)을 그대로 쓰면', value: 0xfa050000 | SYSRESETREQ },
  ])('$title 리셋하지 않는다', ({ value }) => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(VTOR, SRAM_TABLE);
    rp2040.writeUint32(AIRCR, value);
    expect(rp2040.readUint32(VTOR)).toBe(SRAM_TABLE);
  });

  it('키가 맞아도 SYSRESETREQ가 꺼져 있으면 리셋하지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(VTOR, SRAM_TABLE);
    rp2040.writeUint32(AIRCR, KEY);
    expect(rp2040.readUint32(VTOR)).toBe(SRAM_TABLE);
  });

  it('쓴 코어만 리셋하고 다른 코어의 PPB 상태는 남긴다(§2.4.2.9)', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(VTOR, SRAM_TABLE);
    asCore1(rp2040, () => rp2040.writeUint32(VTOR, SRAM_TABLE));
    rp2040.writeUint32(AIRCR, KEY | SYSRESETREQ);
    expect(rp2040.readUint32(VTOR)).toBe(0);
    expect(asCore1(rp2040, () => rp2040.readUint32(VTOR))).toBe(SRAM_TABLE);
  });

  it('코어 1이 쓰면 코어 1만 리셋한다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(VTOR, SRAM_TABLE);
    asCore1(rp2040, () => {
      rp2040.writeUint32(VTOR, SRAM_TABLE);
      rp2040.writeUint32(AIRCR, KEY | SYSRESETREQ);
    });
    expect(rp2040.readUint32(VTOR)).toBe(SRAM_TABLE);
    expect(asCore1(rp2040, () => rp2040.readUint32(VTOR))).toBe(0);
  });

  it('칩의 주변장치는 리셋하지 않는다', () => {
    const rp2040 = createRP2040();
    const TIMER_ALARM0 = 0x40054010;
    rp2040.writeUint32(TIMER_ALARM0, 0x1234);
    rp2040.writeUint32(AIRCR, KEY | SYSRESETREQ);
    expect(rp2040.readUint32(TIMER_ALARM0)).toBe(0x1234);
  });

  it('NVIC_SystemReset()이 쓰는 str 한 번으로 리셋 벡터로 돌아가 다음 명령을 실행한다', () => {
    // pico-sdk core_cm0plus.h의 NVIC_SystemReset: AIRCR = (0x5FA << 16) | SYSRESETREQ
    const rp2040 = createRP2040();
    const { core } = rp2040;
    core.reset();
    core.PC = CODE;
    core.registers[0] = AIRCR;
    core.registers[1] = KEY | SYSRESETREQ;
    rp2040.writeUint16(CODE, opcodeSTR(1, 0, 0));
    rp2040.step();
    expect(core.PC).toBe(ROM_RESET);
    expect(core.SP).toBe(ROM_STACK);
    rp2040.step();
    expect(core.PC).toBe(ROM_RESET + 2);
  });
});

describe('AIRCR.VECTCLRACTIVE', () => {
  it('디버거가 멈춘 코어에서는 활성 예외를 지우고 스레드 모드 IPSR 0으로 돌린다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    core.IPSR = 16 + 5;
    core.currentMode = ExecutionMode.Mode_Handler;
    rp2040.debug.setHalted(core, true);
    rp2040.writeUint32(AIRCR, KEY | VECTCLRACTIVE);
    expect(core.IPSR).toBe(0);
    expect(core.currentMode).toBe(ExecutionMode.Mode_Thread);
  });

  it('활성 IRQ 표시도 지운다(라인이 high인 채 다시 올라와도 pending이 된다)', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    core.nvic.setLine(5, true);
    core.nvic.enable(1 << 5);
    core.nvic.take(4);
    core.nvic.activate(5);
    // 처리 중이라 라인이 계속 high여도 다시 pending이 되지 않는다.
    core.nvic.setLine(5, true);
    expect(core.nvic.pending).toBe(0);
    rp2040.debug.setHalted(core, true);
    rp2040.writeUint32(AIRCR, KEY | VECTCLRACTIVE);
    core.nvic.setLine(5, true);
    expect(core.nvic.pending).toBe(1 << 5);
  });

  it('멈추지 않은 코어에서는 무시한다(DAP만 켤 수 있다)', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    core.IPSR = 16 + 5;
    core.currentMode = ExecutionMode.Mode_Handler;
    rp2040.writeUint32(AIRCR, KEY | VECTCLRACTIVE);
    expect(core.IPSR).toBe(16 + 5);
  });

  it('키가 틀리면 멈춘 코어에서도 무시하고 비트는 자동으로 지워져 0으로 읽힌다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    core.IPSR = 16 + 5;
    rp2040.debug.setHalted(core, true);
    rp2040.writeUint32(AIRCR, VECTCLRACTIVE);
    expect(core.IPSR).toBe(16 + 5);
    expect(rp2040.readUint32(AIRCR)).toBe(0xfa050000);
  });
});

describe('CCR', () => {
  it('STKALIGN(비트 9)과 UNALIGN_TRP(비트 3)가 1로 읽힌다(본문 "항상 1")', () => {
    // 표 110의 Reset 열은 0x0이지만 설명이 "Always reads as one"이라 본문을 따른다.
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(CCR)).toBe(0x208);
  });

  it('쓰기는 읽기 전용이라 값을 바꾸지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(CCR, 0xffffffff);
    expect(rp2040.readUint32(CCR)).toBe(0x208);
    rp2040.writeUint32(CCR, 0);
    expect(rp2040.readUint32(CCR)).toBe(0x208);
  });
});

describe('SHCSR', () => {
  it('리셋 직후 0이다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(SHCSR)).toBe(0);
  });

  it('SVCALLPENDED(비트 15)에 1을 쓰면 SVCall이 pending이 되어 1로 읽힌다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SHCSR, 0x8000);
    expect(rp2040.readUint32(SHCSR)).toBe(0x8000);
    expect(rp2040.core.nvic.isSystemPending(EXC_SVCALL)).toBe(true);
  });

  it('0을 쓰면 pending이 지워진다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SHCSR, 0x8000);
    rp2040.writeUint32(SHCSR, 0);
    expect(rp2040.readUint32(SHCSR)).toBe(0);
    expect(rp2040.core.nvic.isSystemPending(EXC_SVCALL)).toBe(false);
  });

  it('예약 비트는 저장하지 않고 0으로 읽힌다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SHCSR, 0xffff7fff);
    expect(rp2040.readUint32(SHCSR)).toBe(0);
  });

  it('SVC 명령이 세운 pending도 1로 읽힌다', () => {
    const rp2040 = createRP2040();
    rp2040.core.nvic.pendSvCall();
    expect(rp2040.readUint32(SHCSR)).toBe(0x8000);
  });

  it('SVCall pending이 새로 생기면 WFI 대기가 풀린다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    core.waiting = true;
    rp2040.writeUint32(SHCSR, 0x8000);
    expect(core.waiting).toBe(false);
  });

  it('SEVONPEND가 켜져 있으면 새로 생긴 pending만 이벤트를 세운다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    rp2040.writeUint32(SCR, 1 << 4);
    rp2040.writeUint32(SHCSR, 0x8000);
    expect(core.eventRegistered).toBe(true);
    core.eventRegistered = false;
    rp2040.writeUint32(SHCSR, 0x8000);
    expect(core.eventRegistered).toBe(false);
  });

  it('쓰기로 세운 SVCall pending은 다음 명령 경계에서 예외로 처리된다', () => {
    const rp2040 = createRP2040();
    const { core } = rp2040;
    rp2040.writeUint32(VTOR, SRAM_TABLE);
    core.PC = CODE;
    rp2040.writeUint32(SHCSR, 0x8000);
    rp2040.step();
    expect(core.IPSR).toBe(EXC_SVCALL);
    expect(rp2040.readUint32(SHCSR)).toBe(0);
  });
});

describe('VTOR·SHPR2·SHPR3 쓰기 마스크', () => {
  it('VTOR은 TBLOFF(31:8)만 저장한다(표 107)', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(VTOR, 0xffffffff);
    expect(rp2040.readUint32(VTOR)).toBe(0xffffff00);
  });

  it('SHPR2는 PRI_11(31:30)만 저장한다(표 111)', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SHPR2, 0xffffffff);
    expect(rp2040.readUint32(SHPR2)).toBe(0xc0000000);
  });

  it('SHPR3는 PRI_15(31:30)와 PRI_14(23:22)만 저장한다(표 112)', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SHPR3, 0xffffffff);
    expect(rp2040.readUint32(SHPR3)).toBe(0xc0c00000);
  });

  it('마스크해도 SVCall·PendSV·SysTick 우선순위는 그대로 쓰인다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(SHPR2, 0x80000000);
    rp2040.writeUint32(SHPR3, 0x40800000);
    const { nvic } = rp2040.core;
    expect(nvic.exceptionPriority(11)).toBe(2);
    expect(nvic.exceptionPriority(14)).toBe(2);
    expect(nvic.exceptionPriority(15)).toBe(1);
  });
});

describe('MPU', () => {
  it('MPU_TYPE은 DREGION=8이고 나머지는 0이다(표 114). 쓰기는 무시한다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(MPU_TYPE)).toBe(0x800);
    rp2040.writeUint32(MPU_TYPE, 0xffffffff);
    expect(rp2040.readUint32(MPU_TYPE)).toBe(0x800);
  });

  it('MPU_CTRL은 리셋값 0이고 PRIVDEFENA·HFNMIENA·ENABLE(2:0)만 저장한다(표 115)', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(MPU_CTRL)).toBe(0);
    rp2040.writeUint32(MPU_CTRL, 0xffffffff);
    expect(rp2040.readUint32(MPU_CTRL)).toBe(0x7);
  });

  it('MPU_RNR은 리셋값 0이고 REGION(3:0)만 저장한다(표 116)', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(MPU_RNR)).toBe(0);
    rp2040.writeUint32(MPU_RNR, 0xffffffff);
    expect(rp2040.readUint32(MPU_RNR)).toBe(0xf);
  });

  it('MPU_RASR은 비트 7:6을 뺀 나머지를 저장한다(표 118)', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(MPU_RASR)).toBe(0);
    rp2040.writeUint32(MPU_RASR, 0xffffffff);
    expect(rp2040.readUint32(MPU_RASR)).toBe(0xffffff3f);
  });

  it('MPU_RBAR은 ADDR(31:8)을 저장하고 VALID(4)는 항상 0이며 REGION(3:0)은 MPU_RNR을 돌려준다(표 117)', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(MPU_RNR, 0x3);
    rp2040.writeUint32(MPU_RBAR, 0x20000000);
    expect(rp2040.readUint32(MPU_RBAR)).toBe(0x20000003);
    rp2040.writeUint32(MPU_RBAR, 0xffffff00);
    expect(rp2040.readUint32(MPU_RBAR)).toBe(0xffffff03);
  });

  it('MPU_RBAR의 예약 비트 7:5는 저장하지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(MPU_RBAR, 0xffffffe0);
    expect(rp2040.readUint32(MPU_RBAR)).toBe(0xffffff00);
  });

  it('MPU_RNR 8~15는 하위 3비트가 같은 영역과 저장소를 나눈다(가정: 영역은 8개)', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(MPU_RNR, 1);
    rp2040.writeUint32(MPU_RASR, 0x00010001);
    rp2040.writeUint32(MPU_RNR, 9);
    expect(rp2040.readUint32(MPU_RASR)).toBe(0x00010001);
  });

  it('MPU_RBAR에 VALID=1로 쓰면 MPU_RNR이 REGION으로 바뀐다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(MPU_RBAR, 0x10000000 | 0x10 | 0x5);
    expect(rp2040.readUint32(MPU_RNR)).toBe(0x5);
    expect(rp2040.readUint32(MPU_RBAR)).toBe(0x10000005);
  });

  it('MPU_RBAR·MPU_RASR은 MPU_RNR이 고른 영역마다 따로 저장한다(8개)', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(MPU_RNR, 1);
    rp2040.writeUint32(MPU_RBAR, 0x11000000);
    rp2040.writeUint32(MPU_RASR, 0x00010001);
    rp2040.writeUint32(MPU_RNR, 2);
    expect(rp2040.readUint32(MPU_RBAR)).toBe(0x00000002);
    expect(rp2040.readUint32(MPU_RASR)).toBe(0);
    rp2040.writeUint32(MPU_RBAR, 0x22000000);
    rp2040.writeUint32(MPU_RNR, 1);
    expect(rp2040.readUint32(MPU_RBAR)).toBe(0x11000001);
    expect(rp2040.readUint32(MPU_RASR)).toBe(0x00010001);
  });

  it('코어마다 따로 가지며 코어 리셋이 지운다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(MPU_CTRL, 0x5);
    rp2040.writeUint32(MPU_RBAR, 0x20000000);
    rp2040.writeUint32(MPU_RASR, 0x00010001);
    expect(asCore1(rp2040, () => rp2040.readUint32(MPU_CTRL))).toBe(0);
    expect(asCore1(rp2040, () => rp2040.readUint32(MPU_RBAR))).toBe(0);
    expect(asCore1(rp2040, () => rp2040.readUint32(MPU_RASR))).toBe(0);
    rp2040.core.reset();
    expect(rp2040.readUint32(MPU_CTRL)).toBe(0);
    expect(rp2040.readUint32(MPU_RBAR)).toBe(0);
    expect(rp2040.readUint32(MPU_RASR)).toBe(0);
  });
});
