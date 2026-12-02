// watchdog 타이머 만료를 RP2040 버스로 확인한다. 레지스터는 데이터시트 §4.7.6을 따른다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';

const WATCHDOG_BASE = 0x40058000;
const CTRL = WATCHDOG_BASE + 0x00;
const LOAD = WATCHDOG_BASE + 0x04;
const REASON = WATCHDOG_BASE + 0x08;
const SCRATCH0 = WATCHDOG_BASE + 0x0c;

const CTRL_TRIGGER = 1 << 31;
const CTRL_ENABLE = 1 << 30;
const REASON_FORCE = 1 << 1;
const REASON_TIMER = 1 << 0;

// 리셋 뒤 코어가 읽을 bootrom 벡터 테이블: 0번지 SP, 4번지 리셋 벡터(Thumb 비트 포함)
const ROM_STACK = 0x20041000;
const ROM_RESET = 0x000000ee;

function createChip() {
  const clock = new MockClock();
  const rp2040 = new RP2040(clock);
  // 기본 처리기가 남기는 "Watchdog reset" 정보 로그로 테스트 출력을 채우지 않는다
  rp2040.logger = { debug() {}, info() {}, warn() {}, error() {} };
  rp2040.loadBootrom(new Uint32Array([ROM_STACK, ROM_RESET | 1]));
  // 리셋 여부를 PC로 구분하려고 flash 주소에서 실행 중인 것처럼 둔다
  rp2040.core.PC = 0x10000100;
  return { clock, rp2040 };
}

describe('watchdog 만료', () => {
  it('리셋 처리기가 칩을 리셋하지 않아도 만료 알림은 한 번만 오고 시뮬레이션 시간이 진행된다', () => {
    const { clock, rp2040 } = createChip();
    let triggers = 0;
    rp2040.watchdog.onWatchdogTrigger = () => {
      triggers++;
      if (triggers > 5) {
        throw new Error('watchdog 알람이 같은 시각에 반복해서 울렸다');
      }
    };

    // 정정 RP2040-E1 때문에 카운터가 1µs에 2씩 줄어든다. LOAD 20은 10µs 뒤 만료다.
    rp2040.writeUint32(LOAD, 20);
    rp2040.writeUint32(CTRL, CTRL_ENABLE);

    clock.advance(9);
    expect(triggers).toBe(0);
    clock.advance(1);
    expect(triggers).toBe(1);
    expect(rp2040.readUint32(REASON)).toBe(REASON_TIMER);

    clock.advance(1_000_000);
    expect(triggers).toBe(1);
  });

  // 데이터시트 §4.7.1: watchdog은 0에 닿으면 칩 일부를 다시 시작한다.
  // §4.7.4: SCRATCH 레지스터는 soft reset 뒤에도 남는다.
  it('기본 처리기는 만료 시 칩을 리셋하고 REASON·SCRATCH를 남긴다', () => {
    const { clock, rp2040 } = createChip();
    rp2040.writeUint32(SCRATCH0, 0x12345678);
    rp2040.writeUint32(LOAD, 20);
    rp2040.writeUint32(CTRL, CTRL_ENABLE);

    clock.advance(9);
    expect(rp2040.core.PC).toBe(0x10000100);
    clock.advance(1);
    expect(rp2040.core.PC).toBe(ROM_RESET);
    expect(rp2040.core.SP).toBe(ROM_STACK);
    expect(rp2040.readUint32(REASON)).toBe(REASON_TIMER);
    expect(rp2040.readUint32(SCRATCH0)).toBe(0x12345678);
  });

  it('CTRL.TRIGGER를 쓰면 기본 처리기가 칩을 리셋하고 REASON에 FORCE를 남긴다', () => {
    const { rp2040 } = createChip();
    rp2040.writeUint32(CTRL, CTRL_TRIGGER);
    expect(rp2040.core.PC).toBe(ROM_RESET);
    expect(rp2040.readUint32(REASON)).toBe(REASON_FORCE);
  });

  it('기본 처리기의 리셋은 lockup도 푼다', () => {
    const { clock, rp2040 } = createChip();
    rp2040.core.lockedUp = true;
    rp2040.writeUint32(LOAD, 20);
    rp2040.writeUint32(CTRL, CTRL_ENABLE);
    clock.advance(10);
    expect(rp2040.core.lockedUp).toBe(false);
    expect(rp2040.core.PC).toBe(ROM_RESET);
  });
});
