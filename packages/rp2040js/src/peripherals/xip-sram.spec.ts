// XIP 캐시 SRAM 창(0x15000000)을 RP2040 버스와 코어 경계에서 확인한다. 공개 API만 쓴다.
// 근거: 데이터시트 §2.6.3.1(캐시를 켜지 않으면 16KB SRAM으로 쓴다. 세그먼트 전체에 미러된다),
// 표 156(CTRL.EN·POWER_DOWN), 표 157(FLUSH는 SRAM 내용에 영향이 없다), §2.8.5(RAM 전용 UF2의 적재처).
// 에라타 RP2040-E9(watchdog 리셋 뒤 캐시가 다시 켜지고 내용은 남는다). "처음 내용 0"은 데이터시트가 정하지 않은 가정이다.
import { describe, expect, it, vi } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';
import { opcodeLDRimm, opcodeMOVS, opcodeNOP, opcodeSTR } from '../utils/assembler.js';

const XIP_SRAM = 0x15000000;
const XIP_SRAM_SIZE = 0x4000;
const XIP_SRAM_SEGMENT_END = 0x16000000;
const XIP_CTRL_BASE = 0x14000000;
const CTRL = XIP_CTRL_BASE + 0x00;
const FLUSH = XIP_CTRL_BASE + 0x04;

// CTRL 필드(표 156)
const CTRL_EN = 1 << 0;
const CTRL_ERR_BADWRITE = 1 << 1;
const CTRL_POWER_DOWN = 1 << 3;

const EXC_HARDFAULT = 3;
const CODE = 0x20000000;
const HANDLER = 0x20000200;
const STACK_TOP = 0x20001000;
const [r0, r1] = [0, 1];

function createRP2040() {
  return new RP2040(new MockClock());
}

/** EN=0, POWER_DOWN=0으로 써서 16KB SRAM으로 쓸 수 있게 한다. */
function openSram(rp2040: RP2040) {
  rp2040.writeUint32(CTRL, CTRL_ERR_BADWRITE);
}

/** 코어가 CODE에서 시작하고 HardFault 벡터(0번지 bootrom)를 HANDLER로 둔 칩 */
function createCore() {
  const rp2040 = createRP2040();
  rp2040.bootrom[0] = STACK_TOP;
  rp2040.bootrom[1] = CODE | 1;
  rp2040.bootrom[EXC_HARDFAULT] = HANDLER | 1;
  rp2040.reset();
  rp2040.writeUint16(HANDLER, opcodeNOP());
  rp2040.core.PC = CODE;
  rp2040.core.SP = STACK_TOP;
  return rp2040;
}

describe('XIP SRAM: 접근 가능 판정(표 156 EN·POWER_DOWN)', () => {
  it.each([
    { state: 'EN=0, POWER_DOWN=0', ctrl: CTRL_ERR_BADWRITE, accessible: true },
    { state: 'EN=1, POWER_DOWN=0(리셋값)', ctrl: CTRL_ERR_BADWRITE | CTRL_EN, accessible: false },
    { state: 'EN=0, POWER_DOWN=1', ctrl: CTRL_ERR_BADWRITE | CTRL_POWER_DOWN, accessible: false },
    {
      state: 'EN=1 쓰기와 POWER_DOWN=1 쓰기를 함께',
      ctrl: CTRL_ERR_BADWRITE | CTRL_EN | CTRL_POWER_DOWN,
      accessible: false,
    },
  ])('$state: 접근 가능 여부는 $accessible', ({ ctrl, accessible }) => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM, 0xcafef00d);
    rp2040.writeUint32(CTRL, ctrl);
    const faultsBefore = rp2040.busFaults;

    const value = rp2040.readUint32(XIP_SRAM);

    if (accessible) {
      expect(value).toBe(0xcafef00d);
      expect(rp2040.busFaults).toBe(faultsBefore);
    } else {
      expect(value >>> 0).toBe(0xffffffff);
      expect(rp2040.busFaults).toBe(faultsBefore + 1);
    }
  });

  it('접근 불가일 때 쓰기는 값을 바꾸지 않고 busFaults를 올린다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 0x10, 0x11111111);
    rp2040.writeUint32(CTRL, CTRL_ERR_BADWRITE | CTRL_EN);
    const faultsBefore = rp2040.busFaults;

    rp2040.writeUint32(XIP_SRAM + 0x10, 0x22222222);

    expect(rp2040.busFaults).toBe(faultsBefore + 1);
    openSram(rp2040);
    expect(rp2040.readUint32(XIP_SRAM + 0x10)).toBe(0x11111111);
  });

  it('접근 불가일 때 8·16비트 읽기도 폴트이고 0xff·0xffff를 돌려준다', () => {
    const rp2040 = createRP2040();
    const faultsBefore = rp2040.busFaults;
    expect(rp2040.readUint8(XIP_SRAM + 1)).toBe(0xff);
    expect(rp2040.readUint16(XIP_SRAM + 2)).toBe(0xffff);
    expect(rp2040.busFaults).toBeGreaterThan(faultsBefore);
  });

  it('접근 불가일 때 8·16비트 쓰기도 폴트이고 값을 바꾸지 않는다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM, 0x44332211);
    rp2040.writeUint32(CTRL, CTRL_ERR_BADWRITE | CTRL_EN);
    const faultsBefore = rp2040.busFaults;
    rp2040.writeUint8(XIP_SRAM + 1, 0xaa);
    rp2040.writeUint16(XIP_SRAM + 2, 0xbbbb);
    expect(rp2040.busFaults).toBeGreaterThan(faultsBefore);
    openSram(rp2040);
    expect(rp2040.readUint32(XIP_SRAM)).toBe(0x44332211);
  });

  it('접근 불가일 때 경고 로그를 남긴다', () => {
    const rp2040 = createRP2040();
    const warn = vi.spyOn(rp2040.logger, 'warn');
    rp2040.readUint32(XIP_SRAM);
    rp2040.writeUint32(XIP_SRAM, 1);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('XIP SRAM: 세그먼트 미러(주소 & 0x3fff)', () => {
  it('0x15000000, 0x15004000, 0x15FFFFFC가 같은 칸이다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM, 0x01020304);
    expect(rp2040.readUint32(XIP_SRAM + 0x4000)).toBe(0x01020304);
    expect(rp2040.readUint32(0x15ffc000)).toBe(0x01020304);

    rp2040.writeUint32(0x15fffffc, 0x0a0b0c0d);
    expect(rp2040.readUint32(XIP_SRAM + 0x3ffc)).toBe(0x0a0b0c0d);
    expect(rp2040.readUint32(XIP_SRAM + 0x7ffc)).toBe(0x0a0b0c0d);
  });

  it('16KB 안에서 주소 비트 2~13이 다른 워드는 서로 다른 칸이다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    const offsets = [0, ...Array.from({ length: 12 }, (_, index) => 4 << index)];
    offsets.forEach((offset, index) => rp2040.writeUint32(XIP_SRAM + offset, 0x1000 + index));
    offsets.forEach((offset, index) => {
      expect(rp2040.readUint32(XIP_SRAM + offset)).toBe(0x1000 + index);
    });
    expect(offsets.at(-1)).toBe(0x2000);
  });

  it('16KB 경계에서 0x3ffc는 마지막 칸이고 0x4000은 첫 칸이다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + XIP_SRAM_SIZE - 4, 0xaaaaaaaa);
    rp2040.writeUint32(XIP_SRAM + XIP_SRAM_SIZE, 0xbbbbbbbb);
    expect(rp2040.readUint32(XIP_SRAM + XIP_SRAM_SIZE - 4)).toBe(0xaaaaaaaa);
    expect(rp2040.readUint32(XIP_SRAM)).toBe(0xbbbbbbbb);
  });

  it('0x16000000 이상은 이 창이 아니라 미매핑 폴트다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    const faultsBefore = rp2040.busFaults;
    expect(rp2040.readUint32(XIP_SRAM_SEGMENT_END) >>> 0).toBe(0xffffffff);
    expect(rp2040.busFaults).toBe(faultsBefore + 1);
  });
});

describe('XIP SRAM: 접근 폭', () => {
  it('32비트로 쓴 값을 8·16비트로 읽는다(리틀 엔디언)', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 8, 0x11223344);
    expect([0, 1, 2, 3].map((offset) => rp2040.readUint8(XIP_SRAM + 8 + offset))).toEqual([
      0x44, 0x33, 0x22, 0x11,
    ]);
    expect(rp2040.readUint16(XIP_SRAM + 8)).toBe(0x3344);
    expect(rp2040.readUint16(XIP_SRAM + 10)).toBe(0x1122);
  });

  it('8비트 쓰기는 그 바이트만 바꾼다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 8, 0x11223344);
    rp2040.writeUint8(XIP_SRAM + 9, 0xaa);
    expect(rp2040.readUint32(XIP_SRAM + 8)).toBe(0x1122aa44);
  });

  it('16비트 쓰기는 그 하프워드만 바꾼다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 8, 0x11223344);
    rp2040.writeUint16(XIP_SRAM + 10, 0xbeef);
    expect(rp2040.readUint32(XIP_SRAM + 8)).toBe(0xbeef3344);
  });

  it('16KB 경계 바로 안쪽 바이트·하프워드 쓰기는 그 칸에 들어간다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint8(XIP_SRAM + 0x3fff, 0x7e);
    rp2040.writeUint16(XIP_SRAM + 0x3ffc, 0x5a5a);
    expect(rp2040.readUint32(XIP_SRAM + 0x3ffc)).toBe(0x7e005a5a);
    // 미러 주소로 읽어도 같다
    expect(rp2040.readUint8(XIP_SRAM + 0x7fff)).toBe(0x7e);
    expect(rp2040.readUint8(XIP_SRAM)).toBe(0);
  });

  it('워드 경계를 가로지르는 16비트 쓰기(오프셋 3)는 두 워드에 나뉜다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint16(XIP_SRAM + 3, 0xabcd);
    expect(rp2040.readUint8(XIP_SRAM + 3)).toBe(0xcd);
    expect(rp2040.readUint8(XIP_SRAM + 4)).toBe(0xab);
  });
});

describe('XIP SRAM: 내용 보존', () => {
  it('처음 내용은 0이다(가정)', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    for (const offset of [0, 4, 0x1ffc, 0x3ffc]) {
      expect(rp2040.readUint32(XIP_SRAM + offset)).toBe(0);
    }
  });

  // 하드웨어는 EN=1 동안 캐시가 같은 메모리를 채워 내용이 바뀔 수 있다. 이 모델은 캐시가 없어 남는다.
  it('EN을 켰다 꺼도 내용이 남는다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 0x20, 0xdeadbeef);
    rp2040.writeUint32(CTRL, CTRL_ERR_BADWRITE | CTRL_EN);
    openSram(rp2040);
    expect(rp2040.readUint32(XIP_SRAM + 0x20)).toBe(0xdeadbeef);
  });

  it('POWER_DOWN을 켰다 꺼도 내용이 남는다(표 156)', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 0x20, 0xdeadbeef);
    rp2040.writeUint32(CTRL, CTRL_ERR_BADWRITE | CTRL_POWER_DOWN);
    openSram(rp2040);
    expect(rp2040.readUint32(XIP_SRAM + 0x20)).toBe(0xdeadbeef);
  });

  it('FLUSH 쓰기는 내용을 지우지 않는다(표 157)', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 0x20, 0xdeadbeef);
    rp2040.writeUint32(FLUSH, 1);
    expect(rp2040.readUint32(XIP_SRAM + 0x20)).toBe(0xdeadbeef);
  });

  it('XIP_CTRL 레지스터 리셋은 내용을 지우지 않고 CTRL만 리셋값(EN=1)으로 돌린다', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 0x20, 0xdeadbeef);
    rp2040.xipCtrl.reset();
    expect(rp2040.readUint32(CTRL)).toBe(CTRL_EN | CTRL_ERR_BADWRITE);
    expect(rp2040.readUint32(XIP_SRAM + 0x20) >>> 0).toBe(0xffffffff);
    openSram(rp2040);
    expect(rp2040.readUint32(XIP_SRAM + 0x20)).toBe(0xdeadbeef);
  });

  it('칩 리셋은 EN을 1로 돌리고 내용은 지우지 않는다(에라타 RP2040-E9)', () => {
    const rp2040 = createRP2040();
    openSram(rp2040);
    rp2040.writeUint32(XIP_SRAM + 0x20, 0xdeadbeef);
    rp2040.reset();
    expect(rp2040.readUint32(XIP_SRAM + 0x20) >>> 0).toBe(0xffffffff);
    openSram(rp2040);
    expect(rp2040.readUint32(XIP_SRAM + 0x20)).toBe(0xdeadbeef);
  });
});

describe('XIP SRAM: 코어 접근', () => {
  it('접근 가능하면 XIP SRAM에 쓴 Thumb 코드를 실행한다', () => {
    const rp2040 = createCore();
    openSram(rp2040);
    rp2040.writeUint16(XIP_SRAM, opcodeMOVS(r0, 0x42));
    rp2040.writeUint16(XIP_SRAM + 2, opcodeNOP());
    rp2040.core.PC = XIP_SRAM;

    rp2040.step();

    expect(rp2040.core.registers[r0]).toBe(0x42);
    expect(rp2040.core.PC).toBe(XIP_SRAM + 2);
    expect(rp2040.core.IPSR).toBe(0);
  });

  it('미러 주소(0x15004000)에서도 같은 코드를 실행한다', () => {
    const rp2040 = createCore();
    openSram(rp2040);
    rp2040.writeUint16(XIP_SRAM, opcodeMOVS(r0, 0x37));
    rp2040.core.PC = XIP_SRAM + 0x4000;

    rp2040.step();

    expect(rp2040.core.registers[r0]).toBe(0x37);
    expect(rp2040.core.IPSR).toBe(0);
  });

  it('접근 불가일 때 명령 페치는 HardFault로 진입한다', () => {
    const rp2040 = createCore();
    rp2040.core.PC = XIP_SRAM;
    const faultsBefore = rp2040.busFaults;

    rp2040.step();

    expect(rp2040.busFaults).toBeGreaterThan(faultsBefore);
    expect(rp2040.core.IPSR).toBe(EXC_HARDFAULT);
  });

  it('접근 불가일 때 LDR은 HardFault로 진입하고 Rt에 미매핑 읽기 값 0xffffffff가 들어간다', () => {
    const rp2040 = createCore();
    rp2040.writeUint16(CODE, opcodeLDRimm(r0, r1, 0));
    rp2040.core.registers[r0] = 0x1234;
    rp2040.core.registers[r1] = XIP_SRAM;

    rp2040.step();

    expect(rp2040.core.IPSR).toBe(EXC_HARDFAULT);
    // 미매핑 주소 폴트와 같은 규칙이다(docs/design/05-hardfault.md의 한계 절)
    expect(rp2040.core.registers[r0]).toBe(0xffffffff);
  });

  it('접근 불가일 때 STR은 HardFault로 진입하고 값을 쓰지 않는다', () => {
    const rp2040 = createCore();
    rp2040.writeUint16(CODE, opcodeSTR(r0, r1, 0));
    rp2040.core.registers[r0] = 0x5555aaaa;
    rp2040.core.registers[r1] = XIP_SRAM;

    rp2040.step();

    expect(rp2040.core.IPSR).toBe(EXC_HARDFAULT);
    openSram(rp2040);
    expect(rp2040.readUint32(XIP_SRAM)).toBe(0);
  });

  it('접근 가능하면 LDR·STR은 폴트 없이 값을 주고받는다', () => {
    const rp2040 = createCore();
    openSram(rp2040);
    rp2040.writeUint16(CODE, opcodeSTR(r0, r1, 0));
    rp2040.writeUint16(CODE + 2, opcodeLDRimm(2, r1, 0));
    rp2040.core.registers[r0] = 0x5555aaaa;
    rp2040.core.registers[r1] = XIP_SRAM + 0x100;

    rp2040.step();
    rp2040.step();

    expect(rp2040.core.IPSR).toBe(0);
    expect(rp2040.core.registers[2]).toBe(0x5555aaaa);
  });
});
