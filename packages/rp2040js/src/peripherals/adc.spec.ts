import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const ADC_BASE = 0x4004c000;
const CS = ADC_BASE + 0x00;
const FCS = ADC_BASE + 0x08;
const FIFO = ADC_BASE + 0x0c;

const CS_EN = 1 << 0;
const CS_START_ONE = 1 << 2;
const CS_START_MANY = 1 << 3;
const CS_ERR_STICKY = 1 << 10;
const CS_AINSEL_SHIFT = 12;
const CS_RROBIN_SHIFT = 16;

const FCS_EN = 1 << 0;
const FCS_FULL = 1 << 9;
const FCS_UNDER = 1 << 10;
const FCS_OVER = 1 << 11;
const FCS_LEVEL_SHIFT = 16;

/** 변환 1회의 소요 시간(µs). RPADC.sampleTime과 같다. */
const SAMPLE_US = 2;

function fifoLevel(rp2040: RP2040) {
  return (rp2040.readUint32(FCS) >>> FCS_LEVEL_SHIFT) & 0xf;
}

describe('RPADC', () => {
  it('라운드로빈은 RROBIN에 켜진 채널을 차례로 변환한다', () => {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    const channels: number[] = [];
    const onADCRead = rp2040.adc.onADCRead;
    rp2040.adc.onADCRead = (channel) => {
      channels.push(channel);
      onADCRead(channel);
    };
    // AINSEL=1에서 시작해 채널 1, 2를 번갈아 변환한다
    rp2040.writeUint32(
      CS,
      (0b00110 << CS_RROBIN_SHIFT) | (1 << CS_AINSEL_SHIFT) | CS_START_MANY | CS_EN,
    );
    clock.advance(SAMPLE_US * 3);
    expect(channels.slice(0, 4)).toEqual([1, 2, 1, 2]);
  });

  it('FIFO는 8개 결과를 넘치지 않고 담는다', () => {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    rp2040.writeUint32(FCS, FCS_EN);
    for (let i = 0; i < 8; i++) {
      rp2040.writeUint32(CS, CS_START_ONE | CS_EN);
      clock.advance(SAMPLE_US);
    }
    const fcs = rp2040.readUint32(FCS);
    expect(fifoLevel(rp2040)).toEqual(8);
    expect(fcs & FCS_FULL).toBeTruthy();
    expect(fcs & FCS_OVER).toBeFalsy();
  });

  it('CS.ERR_STICKY에 1을 쓰면 그 비트가 지워진다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.adc.completeADCRead(0, true);
    expect(rp2040.readUint32(CS) & CS_ERR_STICKY).toBeTruthy();
    rp2040.writeUint32(CS, CS_ERR_STICKY);
    expect(rp2040.readUint32(CS) & CS_ERR_STICKY).toBeFalsy();
  });

  it('CS.ERR_STICKY 쓰기는 FCS.UNDER를 지우지 않는다', () => {
    const rp2040 = new RP2040(new MockClock());
    rp2040.readUint32(FIFO); // 빈 FIFO 읽기로 UNDER 설정
    expect(rp2040.readUint32(FCS) & FCS_UNDER).toBeTruthy();
    rp2040.writeUint32(CS, CS_ERR_STICKY);
    expect(rp2040.readUint32(FCS) & FCS_UNDER).toBeTruthy();
  });
});
