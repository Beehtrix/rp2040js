import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { IRQ } from '../irq.js';
import { RP2040 } from '../rp2040.js';

const TIMEHW = 0x40054000;
const TIMELW = 0x40054004;
const TIMEHR = 0x40054008;
const TIMELR = 0x4005400c;
const ALARM0 = 0x40054010;
const ALARM1 = 0x40054014;
const ALARM2 = 0x40054018;
const ALARM3 = 0x4005401c;
const ARMED = 0x40054020;
const INTR = 0x40054034;
const INTR_CLEAR = INTR | 0x3000;
const INTE = 0x40054038;
const INTF = 0x4005403c;
const INTS = 0x40054040;
const TIMERAWH = 0x40054024;
const TIMERAWL = 0x40054028;
const PAUSE = 0x40054030;
const DBGPAUSE = 0x4005402c;

function createTimerTest() {
  const clock = new MockClock();
  const rp2040 = new RP2040(clock);
  const advanceMicros = (micros: number) => clock.advance(micros);
  return { clock, rp2040, advanceMicros };
}

describe('RPTimer', () => {
  describe('Alarms', () => {
    it('should set Alarm 1 to armed when writing to ALARM1 register', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(ALARM1, 0x1000);
      expect(rp2040.readUint32(ARMED)).toEqual(0x2);
    });

    it('should disarm Alarm 2 when writing 0x4 to the ARMED register', () => {
      const rp2040 = new RP2040();
      rp2040.writeUint32(ALARM2, 0x1000);
      expect(rp2040.readUint32(ARMED)).toEqual(0x4);
      rp2040.writeUint32(ARMED, 0xff);
      expect(rp2040.readUint32(ARMED)).toEqual(0);
    });

    it('should generate an IRQ 3 interrupt when Alarm 3 fires', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      // Arm the alarm
      rp2040.writeUint32(ALARM3, 1000);
      expect(rp2040.readUint32(ARMED)).toEqual(0x8);
      expect(rp2040.readUint32(INTR)).toEqual(0);
      // Advance time so that the alarm will fire
      clock.advance(2000);
      expect(rp2040.readUint32(ARMED)).toEqual(0);
      expect(rp2040.readUint32(INTR)).toEqual(0x8);
      expect(rp2040.readUint32(INTS)).toEqual(0);
      expect(rp2040.core.nvic.pending).toBe(0);
      // Enable the interrupts for all alarms
      rp2040.writeUint32(INTE, 0xff);
      expect(rp2040.readUint32(INTS)).toEqual(0x8);
      expect(rp2040.core.nvic.pending).toBe(0x8);
      expect(rp2040.core.interruptsUpdated).toEqual(true);
      // Clear the alarm's interrupt
      rp2040.writeUint32(INTR_CLEAR, 0x8);
      expect(rp2040.readUint32(INTS)).toEqual(0);
      // NVIC pending은 래치라 라인이 내려가도 남는다. ICPR로 지운 뒤 다시 pending이 되지 않으면 라인이 low다.
      rp2040.writeUint32(0xe000e280, 0x8); // NVIC_ICPR
      expect(rp2040.core.nvic.pending).toBe(0);
    });

    it('should generate an interrupt if INTF is 1 even when the INTE bit is 0', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      expect(rp2040.readUint32(INTS)).toEqual(0);
      expect(rp2040.readUint32(INTE)).toEqual(0);
      rp2040.writeUint32(INTF, 0x4);
      // The corresponding interrupt bit should be 1
      expect(rp2040.readUint32(INTS)).toEqual(0x4);
    });
  });

  // 데이터시트 §4.6.5 DBGPAUSE: DBG0·DBG1이 켜져 있으면 해당 코어가 디버그 모드(디버거 정지)인 동안 카운터를 멈춘다.
  // 표 DBGPAUSE: DBG0[1]·DBG1[2]만 있고 비트 0은 예약이라 리셋값은 0x6이다.
  // pico-sdk의 TIMER_DBGPAUSE_RESET(0x7)은 예약 비트를 포함하므로 따르지 않는다.
  describe('DBGPAUSE', () => {
    it('리셋값은 0x6이고 쓰기는 DBG0·DBG1 비트만 바꾼다', () => {
      const { rp2040 } = createTimerTest();
      expect(rp2040.readUint32(DBGPAUSE)).toBe(0x6);
      rp2040.writeUint32(DBGPAUSE, 0);
      expect(rp2040.readUint32(DBGPAUSE)).toBe(0x0);
      rp2040.writeUint32(DBGPAUSE, 0x4);
      expect(rp2040.readUint32(DBGPAUSE)).toBe(0x4);
      rp2040.writeUint32(DBGPAUSE, 0xffffffff);
      expect(rp2040.readUint32(DBGPAUSE)).toBe(0x6);
    });

    it('core0이 디버거로 멈춘 동안 카운터와 알람이 멈추고 풀리면 이어 센다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      advanceMicros(12);
      rp2040.writeUint32(ALARM0, 20);
      rp2040.scheduler.setDebugHalted(rp2040.cores[0], true);
      advanceMicros(17);
      expect([rp2040.readUint32(TIMERAWL), rp2040.readUint32(INTR)]).toEqual([12, 0]);
      // PAUSE 레지스터는 펌웨어가 쓴 값만 보인다
      expect(rp2040.readUint32(PAUSE)).toBe(0);
      rp2040.scheduler.setDebugHalted(rp2040.cores[0], false);
      advanceMicros(8);
      expect([rp2040.readUint32(TIMERAWL), rp2040.readUint32(INTR)]).toEqual([20, 0x1]);
    });

    it('DBG1만 켜 두면 core0이 멈춰도 카운터가 진행하고 core1이 멈추면 멈춘다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      rp2040.writeUint32(DBGPAUSE, 0x4);
      rp2040.scheduler.setDebugHalted(rp2040.cores[0], true);
      advanceMicros(10);
      expect(rp2040.readUint32(TIMERAWL)).toBe(10);
      rp2040.scheduler.setDebugHalted(rp2040.cores[1], true);
      advanceMicros(10);
      expect(rp2040.readUint32(TIMERAWL)).toBe(10);
    });

    it('PAUSE를 풀어도 디버거 정지가 남아 있으면 멈춘 채다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      rp2040.writeUint32(PAUSE, 1);
      rp2040.scheduler.setDebugHalted(rp2040.cores[1], true);
      rp2040.writeUint32(PAUSE, 0);
      advanceMicros(10);
      expect(rp2040.readUint32(TIMERAWL)).toBe(0);
    });

    it('칩 리셋 뒤에도 디버거 정지가 남아 있으면 카운터가 멈춰 있다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      rp2040.scheduler.setDebugHalted(rp2040.cores[1], true);
      rp2040.reset();
      advanceMicros(10);
      expect(rp2040.readUint32(TIMERAWL)).toBe(0);
    });
  });

  describe('PAUSE', () => {
    it('PAUSE=1 동안 카운터가 멈춘다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      advanceMicros(12);
      rp2040.writeUint32(PAUSE, 1);
      advanceMicros(17);
      expect([rp2040.readUint32(TIMERAWH), rp2040.readUint32(TIMERAWL)]).toEqual([0, 12]);
    });

    it('PAUSE=1 동안 알람 시각이 지나도 알람이 발생하지 않는다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      advanceMicros(12);
      rp2040.writeUint32(ALARM0, 20);
      rp2040.writeUint32(PAUSE, 1);
      advanceMicros(17);
      expect([rp2040.readUint32(TIMERAWL), rp2040.readUint32(INTR)]).toEqual([12, 0]);
      expect(rp2040.readUint32(ARMED)).toEqual(0x1);
    });

    it('PAUSE 해제 후 남은 시간이 지나야 알람이 발생한다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      advanceMicros(12);
      rp2040.writeUint32(ALARM0, 20);
      rp2040.writeUint32(PAUSE, 1);
      advanceMicros(17);
      rp2040.writeUint32(PAUSE, 0);
      // 카운터 12 → 19: 아직 알람 전
      advanceMicros(7);
      expect([rp2040.readUint32(TIMERAWL), rp2040.readUint32(INTR)]).toEqual([19, 0]);
      // 카운터 20: 알람 발생
      advanceMicros(1);
      expect([rp2040.readUint32(TIMERAWL), rp2040.readUint32(INTR)]).toEqual([20, 0x1]);
      expect(rp2040.readUint32(ARMED)).toEqual(0);
    });

    it('PAUSE 중에 쓴 ALARM은 재개 후 카운터 기준으로 발생한다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      advanceMicros(5);
      rp2040.writeUint32(PAUSE, 1);
      rp2040.writeUint32(ALARM0, 10);
      advanceMicros(100);
      expect(rp2040.readUint32(INTR)).toEqual(0);
      rp2040.writeUint32(PAUSE, 0);
      advanceMicros(4);
      expect(rp2040.readUint32(INTR)).toEqual(0);
      advanceMicros(1);
      expect(rp2040.readUint32(INTR)).toEqual(0x1);
    });
  });

  describe('TIMEHW/TIMELW', () => {
    it('TIMELW 후 TIMEHW를 쓰면 64비트 시간이 설정된다', () => {
      const { rp2040 } = createTimerTest();
      rp2040.writeUint32(TIMELW, 0x12345678);
      rp2040.writeUint32(TIMEHW, 5);
      expect([rp2040.readUint32(TIMERAWH), rp2040.readUint32(TIMERAWL)]).toEqual([5, 0x12345678]);
    });

    it('TIMEHW를 쓰기 전에는 TIMELW 값이 시간에 반영되지 않는다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      advanceMicros(3);
      rp2040.writeUint32(TIMELW, 100);
      expect(rp2040.readUint32(TIMERAWL)).toEqual(3);
    });

    it('설정한 시간부터 카운터가 계속 증가한다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      advanceMicros(3);
      rp2040.writeUint32(TIMELW, 1000);
      rp2040.writeUint32(TIMEHW, 0);
      advanceMicros(5);
      expect(rp2040.readUint32(TIMERAWL)).toEqual(1005);
    });

    it('TIMELR/TIMEHR 래치 읽기가 설정한 시간을 반환한다', () => {
      const { rp2040 } = createTimerTest();
      rp2040.writeUint32(TIMELW, 7);
      rp2040.writeUint32(TIMEHW, 3);
      expect([rp2040.readUint32(TIMELR), rp2040.readUint32(TIMEHR)]).toEqual([7, 3]);
    });

    it('시간을 설정하면 무장된 알람이 새 카운터 기준으로 발생한다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      rp2040.writeUint32(ALARM0, 100);
      rp2040.writeUint32(TIMELW, 90);
      rp2040.writeUint32(TIMEHW, 0);
      advanceMicros(9);
      expect(rp2040.readUint32(INTR)).toEqual(0);
      advanceMicros(1);
      expect(rp2040.readUint32(INTR)).toEqual(0x1);
    });

    it('PAUSE 중에 시간을 설정하면 설정값에서 멈춰 있다', () => {
      const { rp2040, advanceMicros } = createTimerTest();
      rp2040.writeUint32(PAUSE, 1);
      rp2040.writeUint32(TIMELW, 50);
      rp2040.writeUint32(TIMEHW, 0);
      advanceMicros(10);
      expect(rp2040.readUint32(TIMERAWL)).toEqual(50);
    });
  });
});

// 알람 i는 INTR 비트 i이고 IRQ 번호 TIMER_i 라인을 따로 구동한다.
describe('RPTimer: 알람별 IRQ 라인', () => {
  const ATOMIC_XOR = 0x1000;
  const pendingMask = (rp2040: RP2040) => rp2040.core.nvic.pending;
  const alarms = [ALARM0, ALARM1, ALARM2, ALARM3];
  const irqs = [IRQ.TIMER_0, IRQ.TIMER_1, IRQ.TIMER_2, IRQ.TIMER_3];

  it('알람 0~3은 각자 자기 IRQ 라인만 pending으로 만든다', () => {
    alarms.forEach((alarm, i) => {
      const { rp2040, advanceMicros } = createTimerTest();
      rp2040.writeUint32(INTE, 0xf);
      rp2040.writeUint32(alarm, 100);
      advanceMicros(200);
      expect(rp2040.readUint32(INTR)).toBe(1 << i);
      expect(pendingMask(rp2040)).toBe(1 << irqs[i]);
    });
  });

  it('INTE·INTF는 4비트로 잘리고 XOR 별칭은 현재 값에 적용된다', () => {
    const { rp2040 } = createTimerTest();
    for (const reg of [INTE, INTF]) {
      rp2040.writeUint32(reg, 0xffff_ffff);
      expect(rp2040.readUint32(reg)).toBe(0xf);
      rp2040.writeUint32(reg | ATOMIC_XOR, 0x5);
      expect(rp2040.readUint32(reg)).toBe(0xa);
    }
  });

  it('리셋하면 INTE·INTF가 0이 된다', () => {
    const { rp2040 } = createTimerTest();
    rp2040.writeUint32(INTE, 0x3);
    rp2040.writeUint32(INTF, 0x4);
    rp2040.reset();
    expect([INTE, INTF, INTS].map((reg) => rp2040.readUint32(reg))).toEqual([0, 0, 0]);
  });
});

// TIMER는 박자 생성기(WATCHDOG TICK)의 정수 박자를 센다. §4.6.4: watchdog tick이 돌아야 TIMER가 센다.
describe('RPTimer 박자 생성기 연결', () => {
  const WATCHDOG_TICK = 0x4005802c;
  const TICK_ENABLE = 1 << 9;

  it('TIMELR·TIMERAWL은 1 µs 미만을 버린 정수 박자다', () => {
    const { clock, rp2040 } = createTimerTest();
    clock.tick(2999);
    expect(rp2040.readUint32(TIMERAWL)).toBe(2);
    expect(rp2040.readUint32(TIMELR)).toBe(2);
    clock.tick(1);
    expect(rp2040.readUint32(TIMERAWL)).toBe(3);
  });

  it('1 µs 박자 중간에 알람을 써도 목표 박자 시각에 울리고 그때 TIMERAWL은 목표 값이다', () => {
    const { clock, rp2040 } = createTimerTest();
    clock.tick(500);
    rp2040.writeUint32(ALARM0, 10);
    // 목표 박자 10은 10000 ns 시각이다. 0.5 µs 오프셋 때문에 9500 ns에 울리면 안 된다
    clock.tick(9499);
    expect(rp2040.readUint32(INTR)).toBe(0);
    expect(rp2040.readUint32(TIMERAWL)).toBe(9);
    clock.tick(1);
    expect(rp2040.readUint32(INTR)).toBe(1);
    expect(rp2040.readUint32(TIMERAWL)).toBe(10);
  });

  it('TICK.ENABLE=0이면 TIMER가 서고 대기 중인 알람도 울리지 않는다', () => {
    const { clock, rp2040, advanceMicros } = createTimerTest();
    advanceMicros(5);
    rp2040.writeUint32(ALARM0, 10);
    rp2040.writeUint32(WATCHDOG_TICK, 0);
    advanceMicros(1000);
    expect(rp2040.readUint32(TIMERAWL)).toBe(5);
    expect(rp2040.readUint32(INTR)).toBe(0);
    expect(rp2040.readUint32(ARMED)).toBe(1);
    expect(clock.hasAlarm).toBe(false);
  });

  it('TICK.ENABLE를 다시 켜면 선 자리에서 이어 세고 대기 중인 알람을 다시 잡는다', () => {
    const { rp2040, advanceMicros } = createTimerTest();
    advanceMicros(5);
    rp2040.writeUint32(ALARM0, 10);
    rp2040.writeUint32(WATCHDOG_TICK, 0);
    advanceMicros(1000);
    rp2040.writeUint32(WATCHDOG_TICK, TICK_ENABLE);
    advanceMicros(4);
    expect(rp2040.readUint32(INTR)).toBe(0);
    advanceMicros(1);
    expect(rp2040.readUint32(INTR)).toBe(1);
    expect(rp2040.readUint32(TIMERAWL)).toBe(10);
  });

  it('정지 중에 쓴 알람은 재개한 뒤 울린다', () => {
    const { rp2040, advanceMicros } = createTimerTest();
    rp2040.writeUint32(WATCHDOG_TICK, 0);
    rp2040.writeUint32(ALARM1, 3);
    advanceMicros(100);
    expect(rp2040.readUint32(INTR)).toBe(0);
    rp2040.writeUint32(WATCHDOG_TICK, TICK_ENABLE);
    advanceMicros(3);
    expect(rp2040.readUint32(INTR)).toBe(0x2);
  });

  it('CYCLES 분주로 박자가 느려지면 TIMER도 그만큼 느리게 센다', () => {
    const { rp2040, advanceMicros } = createTimerTest();
    // 리셋 직후 clk_ref는 ROSC 6.5 MHz라 CYCLES=12는 약 541.7 kHz다
    rp2040.writeUint32(WATCHDOG_TICK, TICK_ENABLE | 12);
    advanceMicros(1000);
    expect(rp2040.readUint32(TIMERAWL)).toBe(541);
  });

  it('박자 속도가 바뀌면 대기 중인 알람을 새 속도로 다시 잡는다', () => {
    const { rp2040, advanceMicros } = createTimerTest();
    rp2040.writeUint32(ALARM0, 1000);
    advanceMicros(100);
    // 6.5 MHz ÷ 13 = 500 kHz. 남은 900박자는 1800 µs다
    rp2040.writeUint32(WATCHDOG_TICK, TICK_ENABLE | 13);
    advanceMicros(1799);
    expect(rp2040.readUint32(INTR)).toBe(0);
    advanceMicros(1);
    expect(rp2040.readUint32(INTR)).toBe(1);
    expect(rp2040.readUint32(TIMERAWL)).toBe(1000);
  });

  it('PAUSE 중에는 박자가 돌아도 카운터가 서고 박자가 정지했다 재개해도 PAUSE가 유지된다', () => {
    const { rp2040, advanceMicros } = createTimerTest();
    advanceMicros(5);
    rp2040.writeUint32(PAUSE, 1);
    rp2040.writeUint32(WATCHDOG_TICK, 0);
    rp2040.writeUint32(WATCHDOG_TICK, TICK_ENABLE);
    advanceMicros(100);
    expect(rp2040.readUint32(TIMERAWL)).toBe(5);
    rp2040.writeUint32(PAUSE, 0);
    advanceMicros(3);
    expect(rp2040.readUint32(TIMERAWL)).toBe(8);
  });

  it('RP2040.reset()은 카운터를 0으로 돌리고 박자 정지도 풀어 다시 센다', () => {
    const { rp2040, advanceMicros } = createTimerTest();
    advanceMicros(5);
    rp2040.writeUint32(WATCHDOG_TICK, 0);
    rp2040.reset();
    advanceMicros(7);
    expect(rp2040.readUint32(TIMERAWL)).toBe(7);
  });
});
