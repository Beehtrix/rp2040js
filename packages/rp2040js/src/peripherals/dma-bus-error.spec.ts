// DMA 버스 오류 정지(데이터시트 표 125 AHB_ERROR·READ_ERROR·WRITE_ERROR)를 `RP2040`의 버스 경계에서 확인한다.
// 오류 주소는 매핑되지 않은 0x30000000이다. 읽기·쓰기 모두 버스가 폴트로 센다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { ResetBlock } from '../reset-sequence.js';
import { RP2040 } from '../rp2040.js';
import { bit } from '../utils/bit.js';

const DMA_BASE = 0x50000000;
const INTR = DMA_BASE + 0x400;
const INTE0 = DMA_BASE + 0x404;
const SNIFF_CTRL = DMA_BASE + 0x434;
const SNIFF_DATA = DMA_BASE + 0x438;
const CHAN_ABORT = DMA_BASE + 0x444;

const EN = bit(0);
const INCR_READ = bit(4);
const INCR_WRITE = bit(5);
const IRQ_QUIET = bit(21);
const SNIFF_EN = bit(23);
const BUSY = bit(24);
const WRITE_ERROR = bit(29);
const READ_ERROR = bit(30);
const AHB_ERROR = bit(31);
const DATA_SIZE_SHIFT = 2;
const CHAIN_TO_SHIFT = 11;
const TREQ_SEL_SHIFT = 15;
const TREQ_PERMANENT = 0x3f;

const UNMAPPED = 0x30000000;
const SRC = 0x20001000;
const DST = 0x20002000;
// SRAM 끝(0x20042000) 바로 앞 두 워드. 그 다음 워드부터 매핑되지 않는다.
const SRAM_LAST_WORDS = 0x20041ff8;

const reg = (channel: number, offset: number) => DMA_BASE + channel * 0x40 + offset;
const READ_ADDR = 0x00;
const WRITE_ADDR = 0x04;
const TRANS_COUNT = 0x08;
const CTRL_TRIG = 0x0c;
const AL1_CTRL = 0x10;
// 원자적 별칭 주소 오프셋(데이터시트 §2.1.2)
const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLR = 0x3000;

function ctrlValue(sizeCode: number, extra = 0) {
  return (
    EN |
    INCR_READ |
    INCR_WRITE |
    (TREQ_PERMANENT << TREQ_SEL_SHIFT) |
    (sizeCode << DATA_SIZE_SHIFT) |
    extra
  );
}

function setup() {
  const clock = new MockClock();
  const cpu = new RP2040(clock);
  // 기본 로거는 오류 로그에서 예외를 던진다. 비정렬 접근과 매핑 안 된 접근의 로그를 무시한다.
  cpu.logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
  return { clock, cpu };
}

/** 채널을 설정하고 트리거한다. */
function copy(
  cpu: RP2040,
  channel: number,
  { read, write, count, sizeCode = 2, extra = 0 }: Record<string, number>,
) {
  cpu.writeUint32(reg(channel, READ_ADDR), read);
  cpu.writeUint32(reg(channel, WRITE_ADDR), write);
  cpu.writeUint32(reg(channel, TRANS_COUNT), count);
  cpu.writeUint32(reg(channel, CTRL_TRIG), ctrlValue(sizeCode, extra));
}

const ctrl = (cpu: RP2040, channel = 0) => cpu.readUint32(reg(channel, AL1_CTRL)) >>> 0;
const count = (cpu: RP2040, channel = 0) => cpu.readUint32(reg(channel, TRANS_COUNT));

describe('DMA 버스 오류 정지: 읽기 오류', () => {
  it.each([0, 1, 2])(
    '매핑 안 된 주소를 읽으면 READ_ERROR와 AHB_ERROR가 서고 채널이 멈춘다 (크기 코드 %i)',
    (sizeCode) => {
      const { clock, cpu } = setup();
      copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4, sizeCode });
      clock.advance(1);
      const value = ctrl(cpu);
      expect(value & READ_ERROR).toBe(READ_ERROR);
      expect(value & AHB_ERROR).toBe(AHB_ERROR);
      expect(value & WRITE_ERROR).toBe(0);
      expect(value & BUSY).toBe(0);
    },
  );

  it('실패한 전송은 주소와 TRANS_COUNT를 그대로 두고 목적지에 쓰지 않는다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4 });
    clock.advance(1);
    expect(cpu.readUint32(reg(0, READ_ADDR))).toBe(UNMAPPED);
    expect(cpu.readUint32(reg(0, WRITE_ADDR))).toBe(DST);
    expect(count(cpu)).toBe(4);
    expect(cpu.readUint32(DST)).toBe(0);
  });

  it('둘째 전송에서 실패하면 첫 전송은 끝났고 둘째의 주소와 남은 개수가 남는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(SRAM_LAST_WORDS, 0x11111111);
    cpu.writeUint32(SRAM_LAST_WORDS + 4, 0x22222222);
    copy(cpu, 0, { read: SRAM_LAST_WORDS, write: DST, count: 4 });
    clock.advance(1);
    expect(cpu.readUint32(DST)).toBe(0x11111111);
    expect(cpu.readUint32(DST + 4)).toBe(0x22222222);
    expect(cpu.readUint32(DST + 8)).toBe(0);
    expect(cpu.readUint32(reg(0, READ_ADDR))).toBe(0x20042000);
    expect(cpu.readUint32(reg(0, WRITE_ADDR))).toBe(DST + 8);
    expect(count(cpu)).toBe(2);
    expect(ctrl(cpu) & READ_ERROR).toBe(READ_ERROR);
  });

  it('오류 뒤에는 더 전송하지 않고 버스 폴트도 더 늘지 않는다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4 });
    clock.advance(1);
    const faults = cpu.busFaults;
    clock.advance(1000);
    expect(cpu.busFaults).toBe(faults);
    expect(count(cpu)).toBe(4);
  });

  it('오류 뒤 CTRL을 다시 써도 전송을 재개하지 않는다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4 });
    clock.advance(1);
    const faults = cpu.busFaults;
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlValue(2));
    clock.advance(1000);
    expect(cpu.busFaults).toBe(faults);
    expect(ctrl(cpu) & BUSY).toBe(0);
  });
});

describe('DMA 버스 오류 정지: 쓰기 오류', () => {
  it.each([0, 1, 2])(
    '매핑 안 된 주소에 쓰면 WRITE_ERROR와 AHB_ERROR가 서고 채널이 멈춘다 (크기 코드 %i)',
    (sizeCode) => {
      const { clock, cpu } = setup();
      copy(cpu, 0, { read: SRC, write: UNMAPPED, count: 4, sizeCode });
      clock.advance(1);
      const value = ctrl(cpu);
      expect(value & WRITE_ERROR).toBe(WRITE_ERROR);
      expect(value & AHB_ERROR).toBe(AHB_ERROR);
      expect(value & READ_ERROR).toBe(0);
      expect(value & BUSY).toBe(0);
    },
  );

  // 실패한 전송은 주소·개수·스니퍼를 모두 유지한다. 읽기는 성공했지만 READ_ADDR도 올리지 않는다.
  it('실패한 전송은 READ_ADDR·WRITE_ADDR·TRANS_COUNT를 그대로 둔다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: SRC, write: UNMAPPED, count: 4 });
    clock.advance(1);
    expect(cpu.readUint32(reg(0, READ_ADDR))).toBe(SRC);
    expect(cpu.readUint32(reg(0, WRITE_ADDR))).toBe(UNMAPPED);
    expect(count(cpu)).toBe(4);
  });

  it('둘째 전송에서 쓰기가 실패하면 첫 전송은 끝났고 둘째의 주소와 남은 개수가 남는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(SRC, 0x11111111);
    // 목적지가 SRAM 끝을 넘는 둘째 전송에서 실패한다.
    copy(cpu, 0, { read: SRC, write: SRAM_LAST_WORDS + 4, count: 3 });
    clock.advance(1);
    expect(cpu.readUint32(SRAM_LAST_WORDS + 4)).toBe(0x11111111);
    expect(cpu.readUint32(reg(0, READ_ADDR))).toBe(SRC + 4);
    expect(cpu.readUint32(reg(0, WRITE_ADDR))).toBe(0x20042000);
    expect(count(cpu)).toBe(2);
    expect(ctrl(cpu) & WRITE_ERROR).toBe(WRITE_ERROR);
  });

  it('실패한 전송은 스니퍼에 넣지 않는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(SRC, 5);
    cpu.writeUint32(SRC + 4, 7);
    cpu.writeUint32(SNIFF_DATA, 0);
    cpu.writeUint32(SNIFF_CTRL, bit(0) | (15 << 5)); // 채널 0, SUM
    copy(cpu, 0, { read: SRC, write: SRAM_LAST_WORDS + 4, count: 3, extra: SNIFF_EN });
    clock.advance(1);
    // 첫 전송(5)만 들어간다. 둘째 전송(7)은 쓰기가 실패해 넣지 않는다.
    expect(cpu.readUint32(SNIFF_DATA)).toBe(5);
  });
});

describe('DMA 버스 오류 정지: 오류 비트', () => {
  function readErrorChannel() {
    const t = setup();
    copy(t.cpu, 0, { read: UNMAPPED, write: DST, count: 1 });
    t.clock.advance(1);
    return t;
  }

  it('READ_ERROR에 1을 쓰면 지워지고 AHB_ERROR도 같이 내려간다', () => {
    const { cpu } = readErrorChannel();
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlValue(2) | READ_ERROR);
    expect(ctrl(cpu) & (READ_ERROR | AHB_ERROR)).toBe(0);
  });

  it('0을 쓰면 오류 비트가 그대로 남는다', () => {
    const { cpu } = readErrorChannel();
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlValue(2));
    expect(ctrl(cpu) & (READ_ERROR | AHB_ERROR)).toBe(READ_ERROR | AHB_ERROR);
  });

  it('AHB_ERROR에 1을 써도 지워지지 않는다', () => {
    const { cpu } = readErrorChannel();
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlValue(2) | AHB_ERROR);
    expect(ctrl(cpu) & (READ_ERROR | AHB_ERROR)).toBe(READ_ERROR | AHB_ERROR);
  });

  it('WRITE_ERROR에 1을 써도 READ_ERROR는 남고 AHB_ERROR도 남는다', () => {
    const { cpu } = readErrorChannel();
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlValue(2) | WRITE_ERROR);
    expect(ctrl(cpu) & (READ_ERROR | AHB_ERROR)).toBe(READ_ERROR | AHB_ERROR);
  });

  // 원자적 별칭은 읽은 CTRL과 쓴 값을 합쳐 쓴다. 지우기는 쓴 원래 값의 1인 비트로만 한다(w1c 규칙).
  it('원자적 SET·XOR 별칭으로 다른 비트를 쓰면 오류 비트가 남는다', () => {
    const { cpu } = readErrorChannel();
    const HIGH_PRIORITY = bit(1);
    cpu.writeUint32(reg(0, AL1_CTRL) + ATOMIC_SET, HIGH_PRIORITY);
    expect(ctrl(cpu) & (READ_ERROR | AHB_ERROR | HIGH_PRIORITY)).toBe(
      READ_ERROR | AHB_ERROR | HIGH_PRIORITY,
    );
    cpu.writeUint32(reg(0, AL1_CTRL) + ATOMIC_XOR, HIGH_PRIORITY);
    expect(ctrl(cpu) & (READ_ERROR | AHB_ERROR | HIGH_PRIORITY)).toBe(READ_ERROR | AHB_ERROR);
  });

  it('원자적 CLR 별칭으로 다른 비트를 지우면 오류 비트가 남는다', () => {
    const { cpu } = readErrorChannel();
    cpu.writeUint32(reg(0, AL1_CTRL) + ATOMIC_CLR, INCR_READ);
    expect(ctrl(cpu) & (READ_ERROR | AHB_ERROR | INCR_READ)).toBe(READ_ERROR | AHB_ERROR);
  });

  it('원자적 별칭으로 READ_ERROR에 1을 쓰면 지워진다', () => {
    const { cpu } = readErrorChannel();
    cpu.writeUint32(reg(0, AL1_CTRL) + ATOMIC_SET, READ_ERROR);
    expect(ctrl(cpu) & (READ_ERROR | AHB_ERROR)).toBe(0);
  });

  it('읽기·쓰기 오류가 함께 서면 하나만 지워도 AHB_ERROR는 남는다', () => {
    const { clock, cpu } = readErrorChannel();
    copy(cpu, 0, { read: SRC, write: UNMAPPED, count: 1 });
    clock.advance(1);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR)).toBe(READ_ERROR | WRITE_ERROR);
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlValue(2) | READ_ERROR);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR | AHB_ERROR)).toBe(WRITE_ERROR | AHB_ERROR);
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlValue(2) | WRITE_ERROR);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR | AHB_ERROR)).toBe(0);
  });

  it('칩 리셋이 오류 비트를 지운다', () => {
    const { cpu } = readErrorChannel();
    cpu.reset();
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR | AHB_ERROR)).toBe(0);
  });

  it('DMA 블록 리셋이 오류 비트를 지운다', () => {
    const { cpu } = readErrorChannel();
    cpu.resetSequence.resetBlocks(1 << ResetBlock.DMA);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR | AHB_ERROR)).toBe(0);
  });

  it('오류가 난 채널의 CTRL_TRIG 읽기에도 AHB_ERROR가 보인다', () => {
    const { cpu } = readErrorChannel();
    expect(cpu.readUint32(reg(0, CTRL_TRIG)) >>> 31).toBe(1);
  });

  it('오류 없이 끝난 채널은 오류 비트가 0이다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: SRC, write: DST, count: 2 });
    clock.advance(1);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR | AHB_ERROR)).toBe(0);
  });
});

describe('DMA 버스 오류 정지: 인터럽트와 체인', () => {
  it('오류가 나면 채널 인터럽트 플래그가 선다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4 });
    clock.advance(1);
    expect(cpu.readUint32(INTR)).toBe(1);
  });

  it('IRQ_QUIET가 켜져 있어도 오류 인터럽트 플래그는 선다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4, extra: IRQ_QUIET });
    clock.advance(1);
    expect(cpu.readUint32(INTR)).toBe(1);
  });

  it('INTE0로 연 채널이면 IRQ가 pending이 된다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(INTE0, 1);
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4 });
    clock.advance(1);
    expect(cpu.core.nvic.pending & (1 << 11)).toBe(1 << 11);
  });

  it('CHAIN_TO 채널을 시작하지 않는다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(reg(1, READ_ADDR), SRC);
    cpu.writeUint32(reg(1, WRITE_ADDR), DST + 0x100);
    cpu.writeUint32(reg(1, TRANS_COUNT), 1);
    cpu.writeUint32(reg(1, AL1_CTRL), ctrlValue(2, 1 << CHAIN_TO_SHIFT)); // 자기 자신: 체인 없음
    cpu.writeUint32(SRC, 0x1234);
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4, extra: 1 << CHAIN_TO_SHIFT });
    clock.advance(10);
    expect(ctrl(cpu, 1) & BUSY).toBe(0);
    expect(cpu.readUint32(DST + 0x100)).toBe(0);
    expect(cpu.readUint32(INTR)).toBe(1); // 채널 1은 시작하지 않았으므로 채널 0 비트만
  });

  it('정상 완료는 지금처럼 CHAIN_TO 채널을 시작한다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(SRC, 0x1234);
    cpu.writeUint32(reg(1, READ_ADDR), SRC);
    cpu.writeUint32(reg(1, WRITE_ADDR), DST + 0x100);
    cpu.writeUint32(reg(1, TRANS_COUNT), 1);
    cpu.writeUint32(reg(1, AL1_CTRL), ctrlValue(2, 1 << CHAIN_TO_SHIFT)); // 자기 자신: 체인 없음
    copy(cpu, 0, { read: SRC, write: DST, count: 1, extra: 1 << CHAIN_TO_SHIFT });
    clock.advance(10);
    expect(cpu.readUint32(DST + 0x100)).toBe(0x1234);
  });

  it('CHAN_ABORT는 오류 비트를 지우지 않는다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 4 });
    clock.advance(1);
    cpu.writeUint32(CHAN_ABORT, 1);
    expect(ctrl(cpu) & READ_ERROR).toBe(READ_ERROR);
    expect(count(cpu)).toBe(0);
  });
});

describe('DMA 버스 오류 정지: 오류 비트가 선 채 다시 트리거', () => {
  it('새 트리거는 오류 비트를 지우지 않고 정상 전송을 끝까지 한다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 1 });
    clock.advance(1);
    cpu.writeUint32(INTR, 1);
    cpu.writeUint32(SRC, 0xabcd);
    copy(cpu, 0, { read: SRC, write: DST, count: 1 });
    clock.advance(1);
    expect(cpu.readUint32(DST)).toBe(0xabcd);
    expect(ctrl(cpu) & BUSY).toBe(0);
    expect(ctrl(cpu) & READ_ERROR).toBe(READ_ERROR);
    expect(cpu.readUint32(INTR)).toBe(1); // 정상 완료 인터럽트
  });

  it('새 전송이 또 실패하면 비트가 다시 서고 인터럽트 플래그도 다시 선다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 1 });
    clock.advance(1);
    cpu.writeUint32(reg(0, AL1_CTRL), ctrlValue(2) | READ_ERROR);
    cpu.writeUint32(INTR, 1);
    expect(ctrl(cpu) & READ_ERROR).toBe(0);
    expect(cpu.readUint32(INTR)).toBe(0);
    copy(cpu, 0, { read: UNMAPPED, write: DST, count: 1 });
    clock.advance(1);
    expect(ctrl(cpu) & READ_ERROR).toBe(READ_ERROR);
    expect(cpu.readUint32(INTR)).toBe(1);
  });
});

// bus.ts는 32비트 비정렬 접근을 코어 HardFault용으로 폴트에 센다(내림 정렬한 워드를 읽고 쓴다).
// DMA는 비정렬 주소를 오류로 보지 않는다. 이 테스트가 깨지면 bus.ts의 폴트 가산 규칙이 바뀐 것이다.
describe('DMA 버스 오류 정지: 비정렬 주소', () => {
  it('32비트 비정렬 읽기는 오류가 아니고 내림 정렬한 워드를 옮긴다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(SRC, 0x44332211);
    copy(cpu, 0, { read: SRC + 1, write: DST, count: 1 });
    clock.advance(1);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR | AHB_ERROR)).toBe(0);
    expect(cpu.readUint32(DST)).toBe(0x44332211);
    expect(ctrl(cpu) & BUSY).toBe(0);
  });

  it('32비트 비정렬 쓰기는 오류가 아니다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(SRC, 0x44332211);
    copy(cpu, 0, { read: SRC, write: DST + 2, count: 1 });
    clock.advance(1);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR | AHB_ERROR)).toBe(0);
    expect(cpu.readUint32(DST)).toBe(0x44332211);
  });

  it('16비트 비정렬 읽기·쓰기는 오류가 아니다', () => {
    const { clock, cpu } = setup();
    cpu.writeUint32(SRC, 0x44332211);
    copy(cpu, 0, { read: SRC + 1, write: DST + 1, count: 1, sizeCode: 1 });
    clock.advance(1);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR | AHB_ERROR)).toBe(0);
    expect(ctrl(cpu) & BUSY).toBe(0);
  });

  it('16비트·8비트 접근이 매핑 안 된 주소에 닿으면 오류다(홀수 주소 포함)', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED + 1, write: DST, count: 1, sizeCode: 1 });
    clock.advance(1);
    expect(ctrl(cpu) & READ_ERROR).toBe(READ_ERROR);
    copy(cpu, 1, { read: SRC, write: UNMAPPED + 1, count: 1, sizeCode: 1 });
    clock.advance(1);
    expect(ctrl(cpu, 1) & WRITE_ERROR).toBe(WRITE_ERROR);
  });

  it('비정렬이면서 매핑 안 된 주소를 32비트로 읽으면 오류다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: UNMAPPED + 1, write: DST, count: 1 });
    clock.advance(1);
    expect(ctrl(cpu) & READ_ERROR).toBe(READ_ERROR);
  });

  it('비정렬이면서 매핑 안 된 주소에 32비트로 쓰면 오류다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: SRC, write: UNMAPPED + 2, count: 1 });
    clock.advance(1);
    expect(ctrl(cpu) & WRITE_ERROR).toBe(WRITE_ERROR);
  });

  it('여러 전송에 걸친 비정렬 읽기도 매번 오류 없이 끝까지 간다', () => {
    const { clock, cpu } = setup();
    copy(cpu, 0, { read: SRC + 1, write: DST, count: 3 });
    clock.advance(1);
    expect(ctrl(cpu) & (READ_ERROR | WRITE_ERROR)).toBe(0);
    expect(count(cpu)).toBe(0);
    expect(cpu.readUint32(reg(0, READ_ADDR))).toBe(SRC + 1 + 12);
  });
});

// DMA의 0x10 XIP 창 쓰기도 코어와 같이 flash를 바꾸지 않고 버스 오류를 내지 않는다.
// 데이터시트는 이 쓰기를 캐시 항목 삭제로만 설명한다(§2.6.3.2). flash 불변은 해석이고 폭과 CTRL.EN에 관계없다는 것은 가정이다.
describe('DMA 쓰기: 0x10 XIP 창', () => {
  const XIP_WINDOW = 0x10001000;

  it.each([
    { name: '바이트', sizeCode: 0, bytes: 1 },
    { name: '하프워드', sizeCode: 1, bytes: 2 },
    { name: '워드', sizeCode: 2, bytes: 4 },
  ])('$name 전송은 flash를 바꾸지 않고 오류 없이 끝난다', ({ sizeCode, bytes }) => {
    const { clock, cpu } = setup();
    for (let i = 0; i < 16; i++) {
      cpu.flash[0x1000 + i] = 0xa0 + i;
      cpu.writeUint8(SRC + i, i + 1);
    }
    const before = Array.from(cpu.flash.subarray(0x1000, 0x1010));
    copy(cpu, 0, { read: SRC, write: XIP_WINDOW, count: 16 / bytes, sizeCode });
    clock.advance(1);
    const value = ctrl(cpu);
    expect(value & (WRITE_ERROR | READ_ERROR | AHB_ERROR)).toBe(0);
    expect(value & BUSY).toBe(0);
    expect(count(cpu)).toBe(0);
    expect(cpu.busFaults).toBe(0);
    expect(Array.from(cpu.flash.subarray(0x1000, 0x1010))).toEqual(before);
  });

  it('EN이 0이어도 같다', () => {
    const { clock, cpu } = setup();
    cpu.flash.fill(0xa5, 0x1000, 0x1010);
    cpu.writeUint32(0x14000000, 1 << 1);
    cpu.writeUint32(SRC, 0x11223344);
    copy(cpu, 0, { read: SRC, write: XIP_WINDOW, count: 1 });
    clock.advance(1);
    expect(cpu.busFaults).toBe(0);
    expect(cpu.flashView.getUint32(0x1000, true)).toBe(0xa5a5a5a5);
  });
});
