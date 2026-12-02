// SSPICR(WC) 쓰기를 RP2040 버스로 확인한다. 공개 API만 쓰고 SPI0의 레지스터 주소는 데이터시트 표 526을 따른다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { IRQ } from '../irq.js';
import { RP2040 } from '../rp2040.js';

const SPI0_BASE = 0x4003c000;
const SSPDR = SPI0_BASE + 0x008;
const SSPRIS = SPI0_BASE + 0x018;
const SSPICR = SPI0_BASE + 0x020;

// 원자적 별칭 오프셋(데이터시트 §2.1.2). SPI는 버스 interposer가 읽기-수정-쓰기로 바꾸지만
// SSPICR의 읽기 값은 데이터시트에 없다. 아래 기대값은 쓴 값의 1인 비트만 지운다는 가정이다.
const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLEAR = 0x3000;

const RORIC = 1 << 0;
const RTIC = 1 << 1;
const SSPRORINTR = 1 << 0;

// 수신 FIFO(8칸)를 채운 뒤 하나 더 보내 SSPRORINTR(수신 오버런)를 켠다.
// 기본 onTransmit이 바로 완료하므로 SSPDR 쓰기마다 수신 FIFO에 값이 쌓인다.
function setupOverrun() {
  const rp2040 = new RP2040(new MockClock());
  for (let i = 0; i < 9; i++) {
    rp2040.writeUint32(SSPDR, 0);
  }
  expect(rp2040.readUint32(SSPRIS) & SSPRORINTR).toEqual(SSPRORINTR);
  return rp2040;
}

// SSPRTINTR(수신 타임아웃)는 에뮬레이터가 켜지 않아 RTIC가 지우는 경로는 확인하지 못한다.
// SSPRORINTR로 쓰지 않은 비트가 남는지만 확인한다.
describe('RPSPI: SSPICR', () => {
  it.each([
    { alias: 'SET', bits: ATOMIC_SET },
    { alias: 'XOR', bits: ATOMIC_XOR },
    { alias: 'CLR', bits: ATOMIC_CLEAR },
  ])('원자적 $alias 쓰기로 RTIC만 써도 SSPRORINTR는 지워지지 않는다', ({ bits }) => {
    const rp2040 = setupOverrun();
    rp2040.writeUint32(SSPICR | bits, RTIC);
    expect(rp2040.readUint32(SSPRIS) & SSPRORINTR).toEqual(SSPRORINTR);
  });

  // CLR는 읽기 값이 0이면 지울 비트가 없어, 하드웨어 기대값이 없으므로 확인하지 않는다.
  it.each([
    { alias: 'SET', bits: ATOMIC_SET },
    { alias: 'XOR', bits: ATOMIC_XOR },
  ])('원자적 $alias 쓰기로 RORIC에 1을 쓰면 SSPRORINTR가 지워진다', ({ bits }) => {
    const rp2040 = setupOverrun();
    rp2040.writeUint32(SSPICR | bits, RORIC);
    expect(rp2040.readUint32(SSPRIS) & SSPRORINTR).toEqual(0);
  });

  it('일반 쓰기는 RORIC에 1을 쓸 때만 SSPRORINTR를 지운다', () => {
    const rp2040 = setupOverrun();
    rp2040.writeUint32(SSPICR, RTIC);
    expect(rp2040.readUint32(SSPRIS) & SSPRORINTR).toEqual(SSPRORINTR);
    rp2040.writeUint32(SSPICR, RORIC);
    expect(rp2040.readUint32(SSPRIS) & SSPRORINTR).toEqual(0);
  });
});

// 리셋 직후 TX FIFO는 비어 있어 반 이하다. 그래서 TXRIS가 1이다(표 524 리셋값 0x8).
describe('RPSPI: 리셋 직후 SSPRIS', () => {
  const SSPIMSC = SPI0_BASE + 0x014;
  const SSPMIS = SPI0_BASE + 0x01c;
  const TXRIS = 1 << 3;
  const NVIC_ISPR = 0xe000e200;
  const SPI0_IRQ = IRQ.SPI0;

  it('생성 직후와 reset() 뒤 SSPRIS는 0x8이고 TX FIFO가 4칸을 넘으면 TXRIS가 내려간다', () => {
    const rp2040 = new RP2040(new MockClock());
    expect(rp2040.readUint32(SSPRIS)).toBe(TXRIS);
    // 전송을 멈춘다. 첫 쓰기 값은 전송 중으로 빠지고 나머지가 TX FIFO(8칸)에 남는다.
    rp2040.spi[0].onTransmit = () => {};
    for (let i = 0; i < 5; i++) {
      rp2040.writeUint32(SSPDR, i);
    }
    // 4칸은 반 이하라 TXRIS가 남고, 5칸이 되면 내려간다
    expect(rp2040.readUint32(SSPRIS) & TXRIS).toBe(TXRIS);
    rp2040.writeUint32(SSPDR, 5);
    expect(rp2040.readUint32(SSPRIS) & TXRIS).toBe(0);
    rp2040.reset();
    expect(rp2040.readUint32(SSPRIS)).toBe(TXRIS);
  });

  it('리셋 직후 SSPMIS는 0이고 TXIM을 켜면 TXMIS가 서고 SPI0_IRQ가 pending이 된다', () => {
    const rp2040 = new RP2040(new MockClock());
    // SSPIMSC 리셋값 0이 TXRIS를 가려 리셋 직후 IRQ 라인은 low다
    expect(rp2040.readUint32(SSPMIS)).toBe(0);
    expect(rp2040.readUint32(NVIC_ISPR) & (1 << SPI0_IRQ)).toBe(0);
    rp2040.writeUint32(SSPIMSC, TXRIS);
    expect(rp2040.readUint32(SSPMIS)).toBe(TXRIS);
    expect(rp2040.readUint32(NVIC_ISPR) & (1 << SPI0_IRQ)).toBe(1 << SPI0_IRQ);
  });
});
