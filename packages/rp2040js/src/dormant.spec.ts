// chip dormant 진입과 GPIO 깨우기를 RP2040 버스로 확인한다.
// 근거: 데이터시트 §2.11.3(DORMANT 상태), §2.16.5·§2.17.7(발진기 dormant), §2.19.3(dormant_wake).
import { describe, expect, it } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import { RP2040 } from './rp2040.js';
import { opcodeNOP, opcodeSTR } from './utils/assembler.js';

const CLK_REF_CTRL = 0x40008030;
const CLK_SYS_CTRL = 0x4000803c;
const CLK_REF_SRC_XOSC = 2;
// CLK_SYS_CTRL: SRC=1(AUX), AUXSRC는 [7:5]다.
const CLK_SYS_AUX_PLL_SYS = 1 | (0 << 5);
const CLK_SYS_AUX_ROSC = 1 | (2 << 5);
const CLK_SYS_AUX_PLL_USB = 1 | (1 << 5);
const CLK_SYS_AUX_XOSC = 1 | (3 << 5);
const CLK_SYS_AUX_GPIN0 = 1 | (4 << 5);
// CLK_REF_CTRL: SRC=1(AUX), AUXSRC는 [6:5]다. 0은 PLL_USB, 1은 GPIN0이다.
const CLK_REF_AUX_PLL_USB = 1 | (0 << 5);
const CLK_REF_AUX_GPIN0 = 1 | (1 << 5);

const XOSC_CTRL = 0x40024000;
const XOSC_STATUS = 0x40024004;
const XOSC_DORMANT = 0x40024008;
const ROSC_STATUS = 0x40060018;
const ROSC_DORMANT = 0x4006000c;

const DORMANT_COMA = 0x636f6d61;
const DORMANT_WAKE = 0x77616b65;

const IO_BANK0_BASE = 0x40014000;
const INTR0 = IO_BANK0_BASE + 0xf0;
const PROC0_INTE0 = IO_BANK0_BASE + 0x100;
const DORMANT_WAKE_INTE0 = IO_BANK0_BASE + 0x160;
const DORMANT_WAKE_INTF0 = IO_BANK0_BASE + 0x170;

// 핀마다 4비트다(표 315). GPIO10은 레지스터 1의 니블 2다.
const EDGE_HIGH = 1 << 3;
const LEVEL_LOW = 1 << 0;
const GPIO = 10;
const GPIO_INTE = DORMANT_WAKE_INTE0 + 4;
const GPIO_INTR = INTR0 + 4;
const GPIO_NIBBLE = (bits: number) => bits << 8;

const NOP_ADDRESS = 0x20000000;

function createRP2040() {
  const rp2040 = new RP2040(new MockClock());
  for (let i = 0; i < 8; i++) {
    rp2040.writeUint16(NOP_ADDRESS + i * 2, opcodeNOP());
  }
  rp2040.core.PC = NOP_ADDRESS;
  // SDK xosc_init() 뒤 상태다. XOSC는 켜져 있고 안정적이다(FREQ_RANGE 0xaa0, ENABLE 0xfab).
  rp2040.writeUint32(XOSC_CTRL, (0xfab << 12) | 0xaa0);
  return rp2040;
}

/** step()이 명령을 실행했는지를 PC로 본다. NOP 하나가 PC를 2 올린다. */
function stepAdvances(rp2040: RP2040) {
  const pc = rp2040.core.PC;
  rp2040.step();
  return rp2040.core.PC !== pc;
}

function readStable(rp2040: RP2040, status: number) {
  return rp2040.readUint32(status) >>> 31;
}

/** clk_sys를 XOSC로 돌리고 GPIO10 EDGE_HIGH를 dormant_wake에 켠다. SDK sleep_run_from_xosc 뒤 상태다. */
function setupFromXosc() {
  const rp2040 = createRP2040();
  rp2040.writeUint32(CLK_REF_CTRL, CLK_REF_SRC_XOSC);
  // 리셋 직후 LEVEL_LOW가 켜져 있으므로 깨우기 비트는 EDGE_HIGH만 켠다.
  rp2040.writeUint32(GPIO_INTE, GPIO_NIBBLE(EDGE_HIGH));
  return rp2040;
}

// 근원 발진기에 coma를 쓰면 core가 멈춘다. 근원이 아닌 발진기는 실행을 멈추지 않는다.
describe('chip dormant: 진입', () => {
  it('clk_sys 근원이 XOSC일 때 XOSC에 coma를 쓰면 명령을 실행하지 않는다', () => {
    const rp2040 = setupFromXosc();
    expect(stepAdvances(rp2040)).toEqual(true);
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
    expect(readStable(rp2040, XOSC_STATUS)).toEqual(0);
  });

  it('clk_sys 근원이 PLL_SYS(XOSC 경유)일 때 XOSC에 coma를 쓰면 명령을 실행하지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(CLK_SYS_CTRL, CLK_SYS_AUX_PLL_SYS);
    rp2040.writeUint32(GPIO_INTE, GPIO_NIBBLE(EDGE_HIGH));
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
  });

  it('리셋 직후 clk_sys 근원은 ROSC이므로 ROSC에 coma를 쓰면 명령을 실행하지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(GPIO_INTE, GPIO_NIBBLE(EDGE_HIGH));
    rp2040.writeUint32(ROSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
    expect(readStable(rp2040, ROSC_STATUS)).toEqual(0);
  });

  it('clk_sys 근원이 아닌 발진기에 coma를 써도 명령을 계속 실행한다', () => {
    const fromXosc = setupFromXosc();
    fromXosc.writeUint32(ROSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(fromXosc)).toEqual(true);
    expect(readStable(fromXosc, ROSC_STATUS)).toEqual(0);

    const fromRosc = createRP2040();
    fromRosc.writeUint32(CLK_SYS_CTRL, CLK_SYS_AUX_ROSC);
    fromRosc.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(fromRosc)).toEqual(true);
    expect(readStable(fromRosc, XOSC_STATUS)).toEqual(0);
  });
});

describe('chip dormant: 근원 발진기 판정', () => {
  // clk_ref AUX와 clk_sys AUX는 PLL_USB·XOSC에서 나오면 xosc, GPIN이면 발진기가 없어 멈추지 않는다.
  it.each([
    { name: 'clk_ref AUX PLL_USB', ref: CLK_REF_AUX_PLL_USB, sys: undefined, stops: true },
    { name: 'clk_ref AUX GPIN0', ref: CLK_REF_AUX_GPIN0, sys: undefined, stops: false },
    { name: 'clk_sys AUX PLL_USB', ref: undefined, sys: CLK_SYS_AUX_PLL_USB, stops: true },
    { name: 'clk_sys AUX XOSC', ref: undefined, sys: CLK_SYS_AUX_XOSC, stops: true },
    { name: 'clk_sys AUX GPIN0', ref: undefined, sys: CLK_SYS_AUX_GPIN0, stops: false },
  ])('$name 근원에서 XOSC에 coma를 쓰면 정지한다: $stops', ({ ref, sys, stops }) => {
    const rp2040 = createRP2040();
    if (ref !== undefined) {
      rp2040.writeUint32(CLK_REF_CTRL, ref);
    }
    if (sys !== undefined) {
      rp2040.writeUint32(CLK_SYS_CTRL, sys);
    }
    rp2040.writeUint32(GPIO_INTE, GPIO_NIBBLE(EDGE_HIGH));
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(!stops);
  });
});

describe('chip dormant: 명령으로 진입', () => {
  it('DORMANT 레지스터에 coma를 쓰는 str 명령 다음부터 명령을 실행하지 않는다', () => {
    const rp2040 = setupFromXosc();
    // str r1, [r0, #0]: r0은 XOSC DORMANT 주소, r1은 coma다.
    rp2040.writeUint16(NOP_ADDRESS, opcodeSTR(1, 0, 0));
    rp2040.core.registers[0] = XOSC_DORMANT;
    rp2040.core.registers[1] = DORMANT_COMA;
    expect(stepAdvances(rp2040)).toEqual(true);
    expect(rp2040.core.PC).toEqual(NOP_ADDRESS + 2);
    expect(stepAdvances(rp2040)).toEqual(false);
    expect(readStable(rp2040, XOSC_STATUS)).toEqual(0);
  });

  it('WFI 대기(waiting) 중에 dormant로 들어갔다 깨어나도 대기 상태는 유지된다', () => {
    const rp2040 = setupFromXosc();
    rp2040.core.waiting = true;
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(rp2040.core.dormant).toEqual(true);
    rp2040.gpio[GPIO].setInputValue(true);
    expect(rp2040.core.dormant).toEqual(false);
    expect(rp2040.core.waiting).toEqual(true);
  });
});

// dormant_wake INTS가 켜지면 dormant인 발진기를 모두 깨우고 실행을 이어간다.
describe('chip dormant: 깨우기', () => {
  it('dormant_wake가 켜진 핀의 입력이 바뀌면 깨어나고 XOSC가 STABLE·WAKE로 돌아온다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    rp2040.gpio[GPIO].setInputValue(true);
    expect(stepAdvances(rp2040)).toEqual(true);
    expect(readStable(rp2040, XOSC_STATUS)).toEqual(1);
    expect(rp2040.readUint32(XOSC_DORMANT)).toEqual(DORMANT_WAKE);
  });

  it('proc0 INTE만 켜져 있으면 깨어나지 않는다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(CLK_REF_CTRL, CLK_REF_SRC_XOSC);
    rp2040.writeUint32(PROC0_INTE0 + 4, GPIO_NIBBLE(EDGE_HIGH));
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    rp2040.gpio[GPIO].setInputValue(true);
    expect(stepAdvances(rp2040)).toEqual(false);
  });

  it('INTE에 없는 에지는 깨우지 못한다', () => {
    const rp2040 = setupFromXosc();
    rp2040.gpio[GPIO].setInputValue(true);
    rp2040.writeUint32(GPIO_INTR, GPIO_NIBBLE(EDGE_HIGH));
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    // INTE에는 EDGE_HIGH만 있다. 입력이 high에서 low로 바뀌며 켜지는 EDGE_LOW·LEVEL_LOW는 깨우지 못한다.
    rp2040.gpio[GPIO].setInputValue(false);
    expect(stepAdvances(rp2040)).toEqual(false);
  });

  it('진입할 때 INTS가 이미 켜져 있으면 바로 깨어난다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(CLK_REF_CTRL, CLK_REF_SRC_XOSC);
    // 리셋 직후 입력이 low이므로 LEVEL_LOW가 이미 켜져 있다.
    rp2040.writeUint32(GPIO_INTE, GPIO_NIBBLE(LEVEL_LOW));
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(true);
    expect(readStable(rp2040, XOSC_STATUS)).toEqual(1);
    expect(rp2040.readUint32(XOSC_DORMANT)).toEqual(DORMANT_WAKE);
  });

  // 가정: §2.11.3은 발진기 하나를 다시 시작한다고만 쓴다. 에뮬레이터는 dormant인 발진기를 모두 깨운다.
  it('dormant였던 발진기를 모두 깨운다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(ROSC_DORMANT, DORMANT_COMA);
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    rp2040.gpio[GPIO].setInputValue(true);
    expect(stepAdvances(rp2040)).toEqual(true);
    expect(readStable(rp2040, XOSC_STATUS)).toEqual(1);
    expect(readStable(rp2040, ROSC_STATUS)).toEqual(1);
    expect(rp2040.readUint32(ROSC_DORMANT)).toEqual(DORMANT_WAKE);
  });

  it('깨어난 뒤 다시 coma를 쓰면 다시 정지한다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    rp2040.gpio[GPIO].setInputValue(true);
    expect(stepAdvances(rp2040)).toEqual(true);
    // SDK는 깨우기 뒤 에지를 지우고(gpio_acknowledge_irq) 다시 dormant에 들어간다.
    rp2040.writeUint32(GPIO_INTR, GPIO_NIBBLE(EDGE_HIGH));
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
    rp2040.gpio[GPIO].setInputValue(false);
    rp2040.gpio[GPIO].setInputValue(true);
    expect(stepAdvances(rp2040)).toEqual(true);
  });

  it('디버거가 근원 발진기에 wake를 쓰면 정지가 풀린다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_WAKE);
    expect(stepAdvances(rp2040)).toEqual(true);
  });

  it('ROSC 근원에서도 GPIO 입력으로 깨어나고 ROSC가 STABLE·WAKE로 돌아온다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(GPIO_INTE, GPIO_NIBBLE(EDGE_HIGH));
    rp2040.writeUint32(ROSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
    rp2040.gpio[GPIO].setInputValue(true);
    expect(stepAdvances(rp2040)).toEqual(true);
    expect(readStable(rp2040, ROSC_STATUS)).toEqual(1);
    expect(rp2040.readUint32(ROSC_DORMANT)).toEqual(DORMANT_WAKE);
  });

  it('dormant 중 디버거가 dormant_wake INTF를 쓰면 깨어난다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
    rp2040.writeUint32(DORMANT_WAKE_INTF0 + 4, GPIO_NIBBLE(LEVEL_LOW));
    expect(stepAdvances(rp2040)).toEqual(true);
  });
});

// 근원을 바꾸는 CLK_REF_CTRL·CLK_SYS_CTRL 쓰기가 정지 상태를 다시 판단하는지 확인한다.
describe('chip dormant: 근원 변경', () => {
  it('dormant인 발진기로 clk_sys 근원을 바꾸면 그 시점에 정지한다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(ROSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(true);
    // clk_ref를 ROSC로 돌리면 clk_sys 근원이 dormant인 ROSC가 된다.
    rp2040.writeUint32(CLK_REF_CTRL, 0);
    expect(stepAdvances(rp2040)).toEqual(false);
  });

  it('dormant 중 clk_sys 근원이 dormant가 아닌 발진기로 바뀌면 정지가 풀린다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
    rp2040.writeUint32(CLK_REF_CTRL, 0);
    expect(stepAdvances(rp2040)).toEqual(true);
  });

  it('CLK_SYS_CTRL 쓰기로 근원이 dormant인 ROSC가 되면 그 시점에 정지한다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(ROSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(true);
    rp2040.writeUint32(CLK_SYS_CTRL, CLK_SYS_AUX_ROSC);
    expect(stepAdvances(rp2040)).toEqual(false);
  });

  it('dormant 중 CLK_SYS_CTRL 쓰기로 근원이 dormant가 아닌 발진기가 되면 정지가 풀린다', () => {
    const rp2040 = setupFromXosc();
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    expect(stepAdvances(rp2040)).toEqual(false);
    rp2040.writeUint32(CLK_SYS_CTRL, CLK_SYS_AUX_ROSC);
    expect(stepAdvances(rp2040)).toEqual(true);
  });
});
