// watchdog 타이머 만료를 RP2040 버스로 확인한다. 레지스터는 데이터시트 §4.7.6을 따른다.
import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';
import { RPWatchdog } from './watchdog.js';

const WATCHDOG_BASE = 0x40058000;
const CTRL = WATCHDOG_BASE + 0x00;
const LOAD = WATCHDOG_BASE + 0x04;
const REASON = WATCHDOG_BASE + 0x08;

const CTRL_ENABLE = 1 << 30;
const REASON_TIMER = 1 << 0;

describe('watchdog 만료', () => {
  it('리셋 처리기가 칩을 리셋하지 않아도 만료 알림은 한 번만 오고 시뮬레이션 시간이 진행된다', () => {
    const clock = new MockClock();
    const rp2040 = new RP2040(clock);
    let triggers = 0;
    const watchdog = rp2040.peripherals[WATCHDOG_BASE >>> 12] as RPWatchdog;
    watchdog.onWatchdogTrigger = () => {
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
});
