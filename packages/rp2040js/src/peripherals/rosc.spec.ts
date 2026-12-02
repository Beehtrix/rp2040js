// ROSC 레지스터를 RP2040 버스로 확인한다. 공개 API만 쓴다.
// 레지스터는 데이터시트 표 265(목록), 표 266(CTRL), 표 269(DORMANT), 표 270(DIV), 표 272(STATUS)를 따른다.
import { describe, expect, it, vi } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const ROSC_BASE = 0x40060000;
const CTRL = ROSC_BASE + 0x00;
const FREQA = ROSC_BASE + 0x04;
const FREQB = ROSC_BASE + 0x08;
const DORMANT = ROSC_BASE + 0x0c;
const DIV = ROSC_BASE + 0x10;
const STATUS = ROSC_BASE + 0x18;

const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLEAR = 0x3000;

const STATUS_BADWRITE = 1 << 24;
const STATUS_ENABLED = 1 << 12;
const STATUS_STABLE_SHIFT = 31;

// CTRL.ENABLE는 [23:12]다(표 266).
const CTRL_ENABLE_DISABLE = 0xd1e << 12;
const CTRL_ENABLE_ENABLE = 0xfab << 12;

// FREQ_RANGE는 [11:0]이다. 리셋값은 0xaa0이다(표 266).
const FREQ_RANGE_RESET = 0xaa0;

const DORMANT_COMA = 0x636f6d61;
const DORMANT_WAKE = 0x77616b65;

function readStable(rp2040: RP2040) {
  return rp2040.readUint32(STATUS) >>> STATUS_STABLE_SHIFT;
}

function readEnabled(rp2040: RP2040) {
  return rp2040.readUint32(STATUS) & STATUS_ENABLED;
}

function readBadWrite(rp2040: RP2040) {
  return rp2040.readUint32(STATUS) & STATUS_BADWRITE;
}

describe('RPROSC: 리셋 상태', () => {
  it('칩은 ROSC로 시작하므로 리셋 직후 발진 중이다', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(readEnabled(rp2040)).toEqual(STATUS_ENABLED);
    expect(readStable(rp2040)).toEqual(1);
    expect(readBadWrite(rp2040)).toEqual(0);
  });

  it('CTRL은 FREQ_RANGE 리셋값과 발진 중인 ENABLE을, DORMANT는 WAKE를 읽는다', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(rp2040.readUint32(CTRL)).toEqual(CTRL_ENABLE_ENABLE | FREQ_RANGE_RESET);
    expect(rp2040.readUint32(DORMANT)).toEqual(DORMANT_WAKE);
  });
});

describe('RPROSC: CTRL.ENABLE', () => {
  it('DISABLE을 쓰면 ENABLED와 STABLE이 꺼지고 ENABLE을 쓰면 다시 켜진다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, CTRL_ENABLE_DISABLE | FREQ_RANGE_RESET);
    expect(readEnabled(rp2040)).toEqual(0);
    expect(readStable(rp2040)).toEqual(0);
    expect(readBadWrite(rp2040)).toEqual(0);

    rp2040.writeUint32(CTRL, CTRL_ENABLE_ENABLE);
    expect(readEnabled(rp2040)).toEqual(STATUS_ENABLED);
    expect(readStable(rp2040)).toEqual(1);
    expect(readBadWrite(rp2040)).toEqual(0);
  });

  it.each([
    { name: '0', enable: 0x000 },
    { name: '0x123', enable: 0x123 },
    { name: '0xfac', enable: 0xfac },
  ])('잘못된 ENABLE 값 $name은 발진기를 켜고 BADWRITE를 켠다', ({ enable }) => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, CTRL_ENABLE_DISABLE | FREQ_RANGE_RESET);
    rp2040.writeUint32(CTRL, (enable << 12) | FREQ_RANGE_RESET);
    expect(readEnabled(rp2040)).toEqual(STATUS_ENABLED);
    expect(readStable(rp2040)).toEqual(1);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
  });

  it('FREQ_RANGE는 값을 검증하지 않고 쓴 값을 저장한다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, CTRL_ENABLE_ENABLE | 0xfa7);
    expect(rp2040.readUint32(CTRL)).toEqual(CTRL_ENABLE_ENABLE | 0xfa7);
    rp2040.writeUint32(CTRL, CTRL_ENABLE_ENABLE);
    expect(rp2040.readUint32(CTRL)).toEqual(CTRL_ENABLE_ENABLE);
    expect(readBadWrite(rp2040)).toEqual(0);
  });
});

describe('RPROSC: DORMANT', () => {
  it('coma를 쓰면 STABLE이 꺼지고 ENABLED는 유지되며 DORMANT는 coma를 읽는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    expect(readStable(rp2040)).toEqual(0);
    expect(readEnabled(rp2040)).toEqual(STATUS_ENABLED);
    expect(rp2040.readUint32(DORMANT)).toEqual(DORMANT_COMA);
    expect(readBadWrite(rp2040)).toEqual(0);
  });

  it('wake를 쓰면 발진 중인 ROSC의 STABLE이 켜지고 DORMANT는 WAKE를 읽는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    rp2040.writeUint32(DORMANT, DORMANT_WAKE);
    expect(readStable(rp2040)).toEqual(1);
    expect(rp2040.readUint32(DORMANT)).toEqual(DORMANT_WAKE);
    expect(readBadWrite(rp2040)).toEqual(0);
  });

  it.each([
    { name: '0', value: 0 },
    { name: 'coma보다 1 큰 값', value: DORMANT_COMA + 1 },
    { name: 'wake보다 1 큰 값', value: DORMANT_WAKE + 1 },
  ])('잘못된 값 $name을 쓰면 WAKE를 선택하고 BADWRITE를 켠다', ({ value }) => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    rp2040.writeUint32(DORMANT, value);
    expect(rp2040.readUint32(DORMANT)).toEqual(DORMANT_WAKE);
    expect(readStable(rp2040)).toEqual(1);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
  });

  it('발진기가 꺼진 상태에서 wake를 써도 STABLE은 켜지지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, CTRL_ENABLE_DISABLE | FREQ_RANGE_RESET);
    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    rp2040.writeUint32(DORMANT, DORMANT_WAKE);
    expect(readStable(rp2040)).toEqual(0);
  });

  it('dormant 중 ENABLE을 쓰면 ENABLED만 켜고 wake에서 STABLE이 켜진다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, CTRL_ENABLE_DISABLE | FREQ_RANGE_RESET);
    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    rp2040.writeUint32(CTRL, CTRL_ENABLE_ENABLE | FREQ_RANGE_RESET);
    expect(readEnabled(rp2040)).toEqual(STATUS_ENABLED);
    expect(readStable(rp2040)).toEqual(0);
    rp2040.writeUint32(DORMANT, DORMANT_WAKE);
    expect(readStable(rp2040)).toEqual(1);
  });
});

describe('RPROSC: STATUS.BADWRITE', () => {
  function setupBadWrite() {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, 0x123 << 12);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
    return rp2040;
  }

  it('BADWRITE에 1을 쓰면 지워지고 다른 비트를 쓰면 지워지지 않는다', () => {
    const rp2040 = setupBadWrite();
    rp2040.writeUint32(STATUS, STATUS_ENABLED);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
    rp2040.writeUint32(STATUS, STATUS_BADWRITE);
    expect(readBadWrite(rp2040)).toEqual(0);
  });

  it.each([
    { alias: 'SET', bits: ATOMIC_SET },
    { alias: 'XOR', bits: ATOMIC_XOR },
  ])('원자적 $alias 쓰기로 BADWRITE에 1을 쓰면 BADWRITE가 지워진다', ({ bits }) => {
    const rp2040 = setupBadWrite();
    rp2040.writeUint32(STATUS | bits, STATUS_BADWRITE);
    expect(readBadWrite(rp2040)).toEqual(0);
  });

  it.each([
    { alias: 'SET', bits: ATOMIC_SET },
    { alias: 'XOR', bits: ATOMIC_XOR },
    { alias: 'CLR', bits: ATOMIC_CLEAR },
  ])('원자적 $alias 쓰기로 BADWRITE가 아닌 비트만 써도 BADWRITE는 지워지지 않는다', ({ bits }) => {
    const rp2040 = setupBadWrite();
    rp2040.writeUint32(STATUS | bits, STATUS_ENABLED);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
  });
});

describe('RPROSC: FREQA·FREQB·DIV', () => {
  it('쓴 값을 저장해 읽는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(FREQA, 0x96960777);
    rp2040.writeUint32(FREQB, 0x96960555);
    rp2040.writeUint32(DIV, 0xaa0 + 4);
    // bit 31이 켜진 값은 JS에서 음수로 읽히므로 부호 없는 값으로 바꿔 비교한다.
    expect(rp2040.readUint32(FREQA) >>> 0).toEqual(0x96960777);
    expect(rp2040.readUint32(FREQB) >>> 0).toEqual(0x96960555);
    expect(rp2040.readUint32(DIV)).toEqual(0xaa4);
  });

  it('예약 비트는 저장하지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(FREQA, 0xffffffff);
    rp2040.writeUint32(FREQB, 0xffffffff);
    rp2040.writeUint32(DIV, 0xffffffff);
    rp2040.writeUint32(CTRL, 0xffffffff);
    expect(rp2040.readUint32(FREQA) >>> 0).toEqual(0xffff7777);
    expect(rp2040.readUint32(FREQB) >>> 0).toEqual(0xffff7777);
    expect(rp2040.readUint32(DIV)).toEqual(0xfff);
    expect(rp2040.readUint32(CTRL)).toEqual(0xffffff);
  });

  it('DIV의 리셋값은 0xaa0 + 16이다', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(rp2040.readUint32(DIV)).toEqual(0xab0);
  });
});

describe('RPROSC: SDK 호출 순서', () => {
  // SDK rosc.c의 rosc_disable, rosc_restart가 쓰고 읽는 순서를 따른다. rosc_set_dormant는 DORMANT 테스트가 본다.
  it('rosc_disable과 rosc_restart의 STABLE 폴링이 끝나고 BADWRITE는 켜지지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    // rosc_disable: ctrl의 ENABLE만 DISABLE로 바꿔 쓴다.
    const tmp = (rp2040.readUint32(CTRL) & ~(0xfff << 12)) | CTRL_ENABLE_DISABLE;
    rp2040.writeUint32(CTRL, tmp);
    expect(readStable(rp2040)).toEqual(0);
    // rosc_restart: ctrl에 ENABLE만 쓴다. FREQ_RANGE는 0이다.
    rp2040.writeUint32(CTRL, CTRL_ENABLE_ENABLE);
    expect(readStable(rp2040)).toEqual(1);
    expect(readBadWrite(rp2040)).toEqual(0);
  });
});

// ClockSource 계약: running은 ENABLE이고 STABLE이며 dormant가 아닐 때만 true다.
describe('RPROSC: 클록 소스', () => {
  const source = (rp2040: RP2040) => rp2040['rosc'];

  it('리셋 직후에는 발진 중이라 running이 true다', () => {
    expect(source(new RP2040(new MockClock())).running).toEqual(true);
  });

  it('DISABLE을 쓰면 running이 false이고 ENABLE을 쓰면 true다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, CTRL_ENABLE_DISABLE | FREQ_RANGE_RESET);
    expect(source(rp2040).running).toEqual(false);
    rp2040.writeUint32(CTRL, CTRL_ENABLE_ENABLE | FREQ_RANGE_RESET);
    expect(source(rp2040).running).toEqual(true);
  });

  it('dormant에 들어가면 running이 false이고 깨우면 true다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    expect(source(rp2040).running).toEqual(false);
    rp2040.writeUint32(DORMANT, DORMANT_WAKE);
    expect(source(rp2040).running).toEqual(true);
  });

  it('frequency는 roscFreq이고 running이 false여도 값을 낸다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, CTRL_ENABLE_DISABLE | FREQ_RANGE_RESET);
    expect(source(rp2040).frequency).toEqual(6_500_000);
    rp2040.roscFreq = 7_000_000;
    expect(source(rp2040).frequency).toEqual(7_000_000);
  });

  it('running이 바뀔 때와 roscFreq가 바뀔 때만 onChange로 알린다', () => {
    const rp2040 = new RP2040(new MockClock());
    const listener = vi.fn();
    source(rp2040).onChange(listener);
    rp2040.writeUint32(CTRL, CTRL_ENABLE_ENABLE | FREQ_RANGE_RESET);
    expect(listener).toHaveBeenCalledTimes(0);
    rp2040.writeUint32(CTRL, CTRL_ENABLE_DISABLE | FREQ_RANGE_RESET);
    expect(listener).toHaveBeenCalledTimes(1);
    rp2040.roscFreq = 7_000_000;
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
