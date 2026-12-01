// XOSC STATUS.BADWRITE(WC)와 잘못된 값 쓰기를 RP2040 버스로 확인한다. 공개 API만 쓴다.
// 레지스터는 데이터시트 표 260(CTRL), 표 261(STATUS), 표 262(DORMANT)를 따른다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const XOSC_BASE = 0x40024000;
const CTRL = XOSC_BASE + 0x00;
const STATUS = XOSC_BASE + 0x04;
const DORMANT = XOSC_BASE + 0x08;

// 원자적 별칭 오프셋(데이터시트 §2.1.2). 별칭이 WC 비트에 주는 효과는 데이터시트에 없다.
// 아래 기대값은 쓴 값의 1인 비트만 지운다는 가정이다.
// CLR로 bit 24를 쓰는 경우는 하드웨어 기대값의 근거가 없어 확인하지 않는다.
const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLEAR = 0x3000;

const STATUS_BADWRITE = 1 << 24;
const STATUS_STABLE_SHIFT = 31;
const STATUS_ENABLED = 1 << 12;

// CTRL.ENABLE는 [23:12], FREQ_RANGE는 [11:0]이다(표 260).
const CTRL_ENABLE_DISABLE = 0xd1e << 12;
const CTRL_ENABLE_ENABLE = 0xfab << 12;
const FREQ_RANGE_1_15MHZ = 0xaa0;

// DORMANT의 유효값은 "coma"와 "wake"뿐이다(표 262).
const DORMANT_COMA = 0x636f6d61;
const DORMANT_WAKE = 0x77616b65;

// CTRL.ENABLE(bit 23:12)에 잘못된 값을 써서 BADWRITE를 켠다.
function setupBadWrite() {
  const rp2040 = new RP2040(new MockClock());
  rp2040.writeUint32(CTRL, 0x123 << 12);
  expect(rp2040.readUint32(STATUS) & STATUS_BADWRITE).toEqual(STATUS_BADWRITE);
  return rp2040;
}

describe('RPXOSC: STATUS.BADWRITE', () => {
  it.each([
    { alias: 'SET', bits: ATOMIC_SET },
    { alias: 'XOR', bits: ATOMIC_XOR },
    { alias: 'CLR', bits: ATOMIC_CLEAR },
  ])('원자적 $alias 쓰기로 BADWRITE가 아닌 비트만 써도 BADWRITE는 지워지지 않는다', ({ bits }) => {
    const rp2040 = setupBadWrite();
    rp2040.writeUint32(STATUS | bits, STATUS_ENABLED);
    expect(rp2040.readUint32(STATUS) & STATUS_BADWRITE).toEqual(STATUS_BADWRITE);
  });

  it.each([
    { alias: 'SET', bits: ATOMIC_SET },
    { alias: 'XOR', bits: ATOMIC_XOR },
  ])('원자적 $alias 쓰기로 BADWRITE에 1을 쓰면 BADWRITE가 지워진다', ({ bits }) => {
    const rp2040 = setupBadWrite();
    rp2040.writeUint32(STATUS | bits, STATUS_BADWRITE);
    expect(rp2040.readUint32(STATUS) & STATUS_BADWRITE).toEqual(0);
  });

  it('일반 쓰기는 BADWRITE에 1을 쓸 때만 BADWRITE를 지운다', () => {
    const rp2040 = setupBadWrite();
    rp2040.writeUint32(STATUS, STATUS_ENABLED);
    expect(rp2040.readUint32(STATUS) & STATUS_BADWRITE).toEqual(STATUS_BADWRITE);
    rp2040.writeUint32(STATUS, STATUS_BADWRITE);
    expect(rp2040.readUint32(STATUS) & STATUS_BADWRITE).toEqual(0);
  });
});

function readBadWrite(rp2040: RP2040) {
  return rp2040.readUint32(STATUS) & STATUS_BADWRITE;
}

// bit 31은 부호 있는 정수로 읽히므로 시프트로 꺼낸다.
function readStable(rp2040: RP2040) {
  return (rp2040.readUint32(STATUS) >>> STATUS_STABLE_SHIFT) & 1;
}

describe('RPXOSC: CTRL.FREQ_RANGE 잘못된 값', () => {
  it.each([
    { hex: '0xa9f', value: 0xa9f },
    { hex: '0xaa4', value: 0xaa4 },
  ])('FREQ_RANGE $hex 쓰기는 BADWRITE를 켠다', ({ value }) => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, value);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
  });

  // 0은 쓰지 않은 값으로 본다. ENABLE 0을 무시하는 기존 규칙과 같다(데이터시트상 근거는 없는 가정).
  it.each([
    { hex: '0x000', value: 0x000 },
    { hex: '0xaa0', value: 0xaa0 },
    { hex: '0xaa3', value: 0xaa3 },
  ])('FREQ_RANGE $hex 쓰기는 BADWRITE를 켜지 않는다', ({ value }) => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, value);
    expect(readBadWrite(rp2040)).toEqual(0);
  });

  it('Pico SDK 순서(FREQ_RANGE 쓰기 뒤 ENABLE을 SET 별칭으로 쓰기)는 BADWRITE를 켜지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, FREQ_RANGE_1_15MHZ);
    rp2040.writeUint32(CTRL | ATOMIC_SET, CTRL_ENABLE_ENABLE);
    expect(readBadWrite(rp2040)).toEqual(0);
    expect(rp2040.readUint32(STATUS) & STATUS_ENABLED).toEqual(STATUS_ENABLED);
  });

  it('원자적 쓰기는 합친 값으로 FREQ_RANGE를 판정한다', () => {
    // 0x003만 쓰면 잘못된 값이지만 0xaa0과 합친 0xaa3은 유효하다.
    const merged = new RP2040(new MockClock());
    merged.writeUint32(CTRL, FREQ_RANGE_1_15MHZ);
    merged.writeUint32(CTRL | ATOMIC_SET, 0x003);
    expect(readBadWrite(merged)).toEqual(0);

    // 0xaa3만 쓰면 유효하지만 0xaa0과 XOR한 0x003은 잘못된 값이다.
    const invalid = new RP2040(new MockClock());
    invalid.writeUint32(CTRL, FREQ_RANGE_1_15MHZ);
    invalid.writeUint32(CTRL | ATOMIC_XOR, 0xaa3);
    expect(readBadWrite(invalid)).toEqual(STATUS_BADWRITE);
  });
});

describe('RPXOSC: CTRL.ENABLE 기존 판정', () => {
  it('잘못된 FREQ_RANGE와 유효한 ENABLE을 함께 쓰면 BADWRITE를 켜지만 ENABLED와 쓴 값은 유지한다', () => {
    const rp2040 = new RP2040(new MockClock());
    const value = CTRL_ENABLE_ENABLE | 0xaa4;
    rp2040.writeUint32(CTRL, value);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
    expect(rp2040.readUint32(STATUS) & STATUS_ENABLED).toEqual(STATUS_ENABLED);
    expect(rp2040.readUint32(CTRL)).toEqual(value);
  });

  it.each([
    { name: 'DISABLE', value: CTRL_ENABLE_DISABLE },
    { name: 'ENABLE', value: CTRL_ENABLE_ENABLE },
    { name: '0(FREQ_RANGE만 씀)', value: FREQ_RANGE_1_15MHZ },
  ])('ENABLE $name 쓰기는 BADWRITE를 켜지 않는다', ({ value }) => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, value);
    expect(readBadWrite(rp2040)).toEqual(0);
  });
});

describe('RPXOSC: DORMANT 잘못된 값', () => {
  it.each([
    { hex: '0x00000000', value: 0 },
    { hex: '0x636f6d60', value: DORMANT_COMA - 1 },
    { hex: '0x77616b66', value: DORMANT_WAKE + 1 },
  ])('DORMANT $hex 쓰기는 BADWRITE를 켠다', ({ value }) => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(DORMANT, value);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
  });

  it('유효한 DORMANT 쓰기는 BADWRITE를 켜지 않고 STABLE 전이를 유지한다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(CTRL, FREQ_RANGE_1_15MHZ | CTRL_ENABLE_ENABLE);
    expect(readStable(rp2040)).toEqual(1);

    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    expect(readBadWrite(rp2040)).toEqual(0);
    expect(readStable(rp2040)).toEqual(0);

    rp2040.writeUint32(DORMANT, DORMANT_WAKE);
    expect(readBadWrite(rp2040)).toEqual(0);
    expect(readStable(rp2040)).toEqual(1);
  });

  it('원자적 SET 쓰기로 coma 위에 0을 쓰면 합친 값이 coma라 BADWRITE가 켜지지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    rp2040.writeUint32(DORMANT | ATOMIC_SET, 0);
    expect(readBadWrite(rp2040)).toEqual(0);
  });

  it('원자적 SET 쓰기로 coma 위에 wake를 쓰면 합친 값이 잘못돼 BADWRITE가 켜진다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(DORMANT, DORMANT_COMA);
    rp2040.writeUint32(DORMANT | ATOMIC_SET, DORMANT_WAKE);
    expect(readBadWrite(rp2040)).toEqual(STATUS_BADWRITE);
  });
});
