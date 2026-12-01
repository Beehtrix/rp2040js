// XOSC STATUS.BADWRITE(WC) 쓰기를 RP2040 버스로 확인한다. 공개 API만 쓴다.
// 레지스터는 데이터시트 표 260(CTRL)과 표 261(STATUS)을 따른다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const XOSC_BASE = 0x40024000;
const CTRL = XOSC_BASE + 0x00;
const STATUS = XOSC_BASE + 0x04;

// 원자적 별칭 오프셋(데이터시트 §2.1.2). 별칭이 WC 비트에 주는 효과는 데이터시트에 없다.
// 아래 기대값은 쓴 값의 1인 비트만 지운다는 가정이다.
// CLR로 bit 24를 쓰는 경우는 하드웨어 기대값의 근거가 없어 확인하지 않는다.
const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLEAR = 0x3000;

const STATUS_BADWRITE = 1 << 24;
const STATUS_ENABLED = 1 << 12;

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
