// VREG_AND_CHIP_RESET 레지스터를 RP2040 버스로 확인한다. 공개 API만 쓴다.
// 레지스터는 데이터시트 표 189(목록), 표 190(VREG), 표 191(BOD), 표 192(CHIP_RESET)와 §2.12.7을 따른다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const VREG_AND_CHIP_RESET_BASE = 0x40064000;
const VREG = VREG_AND_CHIP_RESET_BASE + 0x00;
const BOD = VREG_AND_CHIP_RESET_BASE + 0x04;
const CHIP_RESET = VREG_AND_CHIP_RESET_BASE + 0x08;

// 원자적 별칭 오프셋(데이터시트 §2.1.2). 별칭이 WC 비트에 주는 효과는 데이터시트에 없다.
// 아래 기대값은 쓴 값의 1인 비트만 지운다는 가정이다.
// CLR로 PSM_RESTART_FLAG를 쓰는 경우는 하드웨어 기대값의 근거가 없어 확인하지 않는다.
const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;

// 상수를 구현에서 가져오지 않고 리터럴로 둔다. 구현 값이 바뀌면 테스트가 실패한다.
// VREG 전원 인가 상태: EN=1, VSEL=0xb(1.10V)(표 190).
// 표 190의 ROK 리셋값은 0이다. 코어가 실행되는 시점에는 레귤레이터가 출력 중이라 ROK=1로 읽는다고 가정한다(§2.10.4).
const VREG_RESET = 0x10b1;
const VREG_ROK = 1 << 12;
// BOD 리셋 상태: EN=1, VSEL=0x9(0.860V)(표 191).
const BOD_RESET = 0x91;
// CHIP_RESET 필드(표 192). 표의 리셋값은 모두 0이다.
// 전원 인가로 시작한 칩은 HAD_POR=1로 읽는다고 본다(§2.12.7).
const HAD_POR = 1 << 8;
const HAD_RUN = 1 << 16;
const HAD_PSM_RESTART = 1 << 20;
const PSM_RESTART_FLAG = 1 << 24;

describe('RPVregAndChipReset: 리셋 상태', () => {
  it('전원 인가 직후 VREG는 1.10V normal 모드, BOD는 0.860V 켜짐, CHIP_RESET은 HAD_POR만 읽는다', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(rp2040.readUint32(VREG)).toEqual(VREG_RESET);
    expect(rp2040.readUint32(BOD)).toEqual(BOD_RESET);
    expect(rp2040.readUint32(CHIP_RESET)).toEqual(HAD_POR);
  });
});

describe('RPVregAndChipReset: VREG·BOD', () => {
  it('VREG는 VSEL·HIZ·EN만 저장하고 ROK는 normal 모드(EN=1, HIZ=0)에서만 1이다', () => {
    const rp2040 = new RP2040(new MockClock());
    // high impedance 모드: 예약 비트와 ROK는 쓰기로 바뀌지 않는다.
    rp2040.writeUint32(VREG, 0xffffffff);
    expect(rp2040.readUint32(VREG)).toEqual(0xf3);
    // shutdown 모드(EN=0)
    rp2040.writeUint32(VREG, 0xa0);
    expect(rp2040.readUint32(VREG)).toEqual(0xa0);
    // normal 모드
    rp2040.writeUint32(VREG, 0xa1);
    expect(rp2040.readUint32(VREG)).toEqual(VREG_ROK | 0xa1);
  });

  it('BOD는 VSEL·EN만 저장한다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.writeUint32(BOD, 0xffffffff);
    expect(rp2040.readUint32(BOD)).toEqual(0xf1);
    rp2040.writeUint32(BOD, 0);
    expect(rp2040.readUint32(BOD)).toEqual(0);
  });
});

describe('RPVregAndChipReset: CHIP_RESET', () => {
  it('HAD_ 필드는 읽기 전용이고 PSM_RESTART_FLAG는 1을 쓰면 지워진다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.vregAndChipReset.chipReset('debug-port');
    // 1로 읽히는 HAD_PSM_RESTART에도 1을 써서 HAD_ 필드가 쓰기로 지워지지 않는지 본다.
    rp2040.writeUint32(CHIP_RESET, ~PSM_RESTART_FLAG >>> 0);
    expect(rp2040.readUint32(CHIP_RESET)).toEqual(HAD_PSM_RESTART | PSM_RESTART_FLAG);
    rp2040.writeUint32(CHIP_RESET, PSM_RESTART_FLAG);
    expect(rp2040.readUint32(CHIP_RESET)).toEqual(HAD_PSM_RESTART);
  });

  it('원자적 별칭 쓰기는 쓴 값의 1인 비트만 PSM_RESTART_FLAG에서 지운다(가정)', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.vregAndChipReset.chipReset('debug-port');
    // XOR 별칭은 읽은 값과 섞인 쓰기가 되지만 PSM_RESTART_FLAG 비트에는 0을 썼다.
    rp2040.writeUint32(CHIP_RESET + ATOMIC_XOR, HAD_POR);
    expect(rp2040.readUint32(CHIP_RESET)).toEqual(HAD_PSM_RESTART | PSM_RESTART_FLAG);
    rp2040.writeUint32(CHIP_RESET + ATOMIC_SET, PSM_RESTART_FLAG);
    expect(rp2040.readUint32(CHIP_RESET)).toEqual(HAD_PSM_RESTART);
  });
});

describe('RPVregAndChipReset: 칩 수준 리셋', () => {
  it.each([
    ['power-on', HAD_POR],
    ['run', HAD_RUN],
    ['debug-port', HAD_PSM_RESTART],
  ] as const)(
    '%s 리셋은 HAD_ 필드 하나만 세우고 VREG·BOD를 리셋값으로 되돌린다',
    (source, hadField) => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(VREG, 0);
      rp2040.writeUint32(BOD, 0);
      rp2040.vregAndChipReset.chipReset(source);
      expect(rp2040.readUint32(VREG)).toEqual(VREG_RESET);
      expect(rp2040.readUint32(BOD)).toEqual(BOD_RESET);
      expect(rp2040.readUint32(CHIP_RESET) & (HAD_POR | HAD_RUN | HAD_PSM_RESTART)).toEqual(
        hadField,
      );
    },
  );

  // §2.12.1: 전원 인가·brown-out·RUN 핀 리셋은 칩 전체를 기본 상태로 되돌린다. 표 192의 flag 리셋값은 0이다.
  // debug port 리셋만 flag를 세운다(§2.12.6).
  it.each([
    ['run', HAD_RUN],
    ['power-on', HAD_POR],
  ] as const)('debug port 리셋이 세운 PSM_RESTART_FLAG를 %s 리셋이 지운다', (source, hadField) => {
    const rp2040 = new RP2040(new MockClock());
    const { vregAndChipReset } = rp2040;
    vregAndChipReset.chipReset('debug-port');
    expect(rp2040.readUint32(CHIP_RESET)).toEqual(HAD_PSM_RESTART | PSM_RESTART_FLAG);
    vregAndChipReset.chipReset(source);
    expect(rp2040.readUint32(CHIP_RESET)).toEqual(hadField);
  });
});
