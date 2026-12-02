// XIP_CTRL 레지스터를 RP2040 버스로 확인한다. 공개 API만 쓴다.
// 레지스터는 데이터시트 §2.6.3.6 표 155(목록), 표 156(CTRL), 표 157(FLUSH), 표 158(STAT)을 따른다.
// 원자적 별칭은 §2.1.2를 따른다.
import { describe, expect, it, vi } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const XIP_CTRL_BASE = 0x14000000;
const CTRL = XIP_CTRL_BASE + 0x00;
const FLUSH = XIP_CTRL_BASE + 0x04;
const STAT = XIP_CTRL_BASE + 0x08;
const CTR_HIT = XIP_CTRL_BASE + 0x0c;
const CTR_ACC = XIP_CTRL_BASE + 0x10;

const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLEAR = 0x3000;

// CTRL 필드(표 156)
const CTRL_EN = 1 << 0;
const CTRL_ERR_BADWRITE = 1 << 1;
const CTRL_POWER_DOWN = 1 << 3;
// STAT 필드(표 158)
const STAT_FLUSH_READY = 1 << 0;
const STAT_FIFO_EMPTY = 1 << 1;

// XIP_NOCACHE_NOALLOC 미러. 캐시를 완전히 우회하는 미러이고 0x10 이외 별칭 쓰기의 예로 쓴다(§2.6.3.1).
const XIP_NOCACHE_NOALLOC = 0x13000100;

function createRP2040() {
  return new RP2040(new MockClock());
}

describe('XIP_CTRL: CTRL', () => {
  it('리셋값은 EN과 ERR_BADWRITE가 켜진 0x3이다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(CTRL)).toBe(CTRL_EN | CTRL_ERR_BADWRITE);
  });

  it.each([
    ['CLR 별칭(0x14003000)', ATOMIC_CLEAR, CTRL_EN, CTRL_ERR_BADWRITE],
    ['SET 별칭(0x14002000)', ATOMIC_SET, CTRL_POWER_DOWN, CTRL_ERR_BADWRITE | CTRL_POWER_DOWN],
    ['XOR 별칭(0x14001000)', ATOMIC_XOR, CTRL_ERR_BADWRITE, CTRL_EN],
  ])('%s는 쓴 비트만 바꾼다', (_name, alias, value, expected) => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(CTRL + alias, value);
    expect(rp2040.readUint32(CTRL)).toBe(expected);
  });

  it('POWER_DOWN·ERR_BADWRITE·EN만 저장하고 POWER_DOWN을 쓰면 EN이 꺼진다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(CTRL, 0xffffffff);
    expect(rp2040.readUint32(CTRL)).toBe(CTRL_POWER_DOWN | CTRL_ERR_BADWRITE);
    rp2040.writeUint32(CTRL, CTRL_EN);
    expect(rp2040.readUint32(CTRL)).toBe(CTRL_EN);
  });

  it('POWER_DOWN이 켜져 있으면 SET 별칭으로 EN만 써도 EN은 0으로 남는다', () => {
    // 표 156: 전원이 꺼진 동안에는 캐시를 켤 수 없다. 별칭이 실제로 쓴 값(POWER_DOWN 포함)을 기준으로 막는다.
    const rp2040 = createRP2040();
    rp2040.writeUint32(CTRL + ATOMIC_SET, CTRL_POWER_DOWN);
    rp2040.writeUint32(CTRL + ATOMIC_SET, CTRL_EN);
    expect(rp2040.readUint32(CTRL)).toBe(CTRL_POWER_DOWN | CTRL_ERR_BADWRITE);
  });

  it('별칭 주소 읽기는 0xffffffff다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(CTRL + ATOMIC_CLEAR) >>> 0).toBe(0xffffffff);
  });
});

describe('XIP_CTRL: FLUSH·STAT', () => {
  it('STAT은 flush가 끝났고 스트리밍 FIFO가 빈 상태를 읽고 FLUSH 쓰기 뒤에도 같다', () => {
    const rp2040 = createRP2040();
    expect(rp2040.readUint32(STAT)).toBe(STAT_FIFO_EMPTY | STAT_FLUSH_READY);
    rp2040.writeUint32(FLUSH, 1);
    expect(rp2040.readUint32(STAT)).toBe(STAT_FIFO_EMPTY | STAT_FLUSH_READY);
    expect(rp2040.readUint32(FLUSH)).toBe(0);
  });

  it('CTR_HIT·CTR_ACC는 0을 읽고 쓰기는 경고 없이 받는다', () => {
    const rp2040 = createRP2040();
    const warn = vi.spyOn(rp2040.logger, 'warn');
    rp2040.writeUint32(CTR_HIT, 1);
    rp2040.writeUint32(CTR_ACC, 1);
    expect(rp2040.readUint32(CTR_HIT)).toBe(0);
    expect(rp2040.readUint32(CTR_ACC)).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('XIP_CTRL: ERR_BADWRITE', () => {
  it('ERR_BADWRITE가 켜져 있으면 XIP 미러 쓰기가 버스 폴트이고 끄면 폴트 없이 무시된다', () => {
    const rp2040 = createRP2040();
    rp2040.writeUint32(XIP_NOCACHE_NOALLOC, 0);
    expect(rp2040.busFaults).toBe(1);
    rp2040.writeUint32(CTRL + ATOMIC_CLEAR, CTRL_ERR_BADWRITE);
    const warn = vi.spyOn(rp2040.logger, 'warn');
    rp2040.writeUint32(XIP_NOCACHE_NOALLOC, 0);
    expect(rp2040.busFaults).toBe(1);
    expect(warn).not.toHaveBeenCalled();
    expect(rp2040.flash[0x100]).toBe(0xff);
  });
});
