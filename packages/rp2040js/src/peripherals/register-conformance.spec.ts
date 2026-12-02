// 레지스터 선언 표를 쓰는 블록이 데이터시트 표와 같은 리셋값·쓰기 마스크·접근 종류를 갖는지 RP2040 버스에서 확인한다.
// 기대값은 데이터시트 레지스터 표(표 번호는 블록 이름 옆 주석)를 원문과 대조해 손으로 옮긴 값이다. 코드의 상수를 가져오지 않는다.
// 예약 비트는 정의되지 않았으므로 쓴 값이 남지 않고 리셋값(0)으로 읽힌다. 이 저장소의 규칙이며 데이터시트는 침묵한다(docs/design/19-register-table.md).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

interface RegisterCase {
  name: string;
  /** 블록 안 오프셋 */
  offset: number;
  /** 'rw' 기본. 'ro'는 쓰기를 무시한다. */
  access?: 'rw' | 'ro';
  /** 데이터시트 Reset 열을 합친 값. 읽기 전용 필드의 값도 포함한다. */
  reset?: number;
  /** 'rw'에서 쓸 수 있는 비트(RW 필드의 합). 기본은 0 */
  mask?: number;
}

interface BlockCase {
  /** 표 번호 안내가 들어간 블록 이름 */
  block: string;
  base: number;
  registers: RegisterCase[];
}

const blocks: BlockCase[] = [
  {
    block: 'SYSCFG (표 364~368)',
    base: 0x40004000,
    registers: [
      // PROC1_DAP_INSTID[31:28]=0x1, PROC0_DAP_INSTID[27:24]=0x0, PROCn_HALTED[1:0]는 RO
      { name: 'PROC_CONFIG', offset: 0x08, reset: 0x10000000, mask: 0xff000000 },
      { name: 'PROC_IN_SYNC_BYPASS', offset: 0x0c, mask: 0x3fffffff },
      { name: 'PROC_IN_SYNC_BYPASS_HI', offset: 0x10, mask: 0x3f },
      // PROCn_SWCLK·SWDI 리셋 1(비트 6,5,2,1), SWDO는 RO(undef), ATTACH 리셋 0
      { name: 'DBGFORCE', offset: 0x14, reset: 0x66, mask: 0xee },
      { name: 'MEMPOWERDOWN', offset: 0x18, mask: 0xff },
    ],
  },
  {
    block: 'BUSCTRL (표 6·7)',
    base: 0x40030000,
    registers: [
      // DMA_W[12], DMA_R[8], PROC1[4], PROC0[0]
      { name: 'BUS_PRIORITY', offset: 0x00, mask: 0x1111 },
      { name: 'BUS_PRIORITY_ACK', offset: 0x04, access: 'ro' },
    ],
  },
  {
    block: 'XIP_CTRL (표 161~163)',
    base: 0x14000000,
    registers: [
      { name: 'STREAM_ADDR', offset: 0x14, mask: 0xfffffffc },
      { name: 'STREAM_CTR', offset: 0x18, mask: 0x003fffff },
      { name: 'STREAM_FIFO', offset: 0x1c, access: 'ro' },
    ],
  },
  {
    block: 'ROSC (표 271·274)',
    base: 0x40060000,
    registers: [
      // PASSWD[11:4] 0x00, ENABLE[3] 0x1, FLIP[2] 0x0, SHIFT[1:0] 0x0
      { name: 'PHASE', offset: 0x14, reset: 0x8, mask: 0xfff },
      { name: 'COUNT', offset: 0x20, mask: 0xff },
    ],
  },
  {
    block: 'USB (표 434·436~438)',
    base: 0x50110000,
    registers: [
      { name: 'USB_MUXING', offset: 0x74, mask: 0xf },
      // RW: TX_DIFFMODE~TX_DP_OE[15:8], DM_PULLDN_EN~DM_PULLUP_HISEL[6:4], DP_PULLDN_EN~DP_PULLUP_HISEL[2:0]. 22:16은 RO
      { name: 'USBPHY_DIRECT', offset: 0x7c, mask: 0xff77 },
      { name: 'USBPHY_DIRECT_OVERRIDE', offset: 0x80, mask: 0x9fff },
      { name: 'USBPHY_TRIM', offset: 0x84, reset: 0x1f1f, mask: 0x1f1f },
    ],
  },
  {
    block: 'SSI (표 607~625)',
    base: 0x18000000,
    registers: [
      { name: 'MWCR', offset: 0x0c, mask: 0x7 },
      { name: 'TXFTLR', offset: 0x18, mask: 0xff },
      { name: 'RXFTLR', offset: 0x1c, mask: 0xff },
      { name: 'IMR', offset: 0x2c, mask: 0x3f },
      { name: 'ISR', offset: 0x30, access: 'ro' },
      { name: 'RISR', offset: 0x34, access: 'ro' },
      { name: 'TXOICR', offset: 0x38, access: 'ro' },
      { name: 'RXOICR', offset: 0x3c, access: 'ro' },
      { name: 'RXUICR', offset: 0x40, access: 'ro' },
      { name: 'MSTICR', offset: 0x44, access: 'ro' },
      { name: 'ICR', offset: 0x48, access: 'ro' },
      { name: 'DMACR', offset: 0x4c, mask: 0x3 },
      { name: 'DMATDLR', offset: 0x50, mask: 0xff },
      { name: 'DMARDLR', offset: 0x54, mask: 0xff },
    ],
  },
];

let rp2040: RP2040;

beforeEach(() => {
  rp2040 = new RP2040(new MockClock());
  rp2040.logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
});

describe.each(blocks)('$block', ({ base, registers }) => {
  describe.each(registers)('$name', (register) => {
    const { offset, access = 'rw', reset = 0, mask = 0 } = register;
    const address = base + offset;
    const keep = reset & ~mask;

    it('리셋 직후 데이터시트의 리셋값을 읽고 미구현 경고를 남기지 않는다', () => {
      expect(rp2040.readUint32(address)).toBe(reset);
      expect(rp2040.logger.warn).not.toHaveBeenCalled();
    });

    if (access === 'rw') {
      it('32비트를 모두 1로 쓰면 쓸 수 있는 비트만 저장한다', () => {
        rp2040.writeUint32(address, 0xffffffff);
        expect(rp2040.readUint32(address)).toBe((keep | mask) >>> 0);
        expect(rp2040.logger.warn).not.toHaveBeenCalled();
      });

      it('칩 리셋은 리셋값으로 되돌린다', () => {
        rp2040.writeUint32(address, 0xffffffff);
        rp2040.reset();
        expect(rp2040.readUint32(address)).toBe(reset);
      });

      it('0을 쓰면 쓸 수 있는 비트가 모두 지워진다', () => {
        rp2040.writeUint32(address, 0xffffffff);
        rp2040.writeUint32(address, 0);
        expect(rp2040.readUint32(address)).toBe(keep >>> 0);
      });
    } else {
      it('쓰기는 값을 바꾸지 않고 경고도 남기지 않는다', () => {
        rp2040.writeUint32(address, 0xffffffff);
        expect(rp2040.readUint32(address)).toBe(reset);
        expect(rp2040.logger.warn).not.toHaveBeenCalled();
      });
    }
  });
});
