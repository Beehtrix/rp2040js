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
  return { rp2040, advanceMicros };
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
  // 리셋값은 0x7이다(pico-sdk TIMER_DBGPAUSE_RESET). 쓸 수 있는 비트는 1·2다(TIMER_DBGPAUSE_BITS 0x6).
  describe('DBGPAUSE', () => {
    it('리셋값은 0x7이고 쓰기는 DBG0·DBG1 비트만 바꾼다', () => {
      const { rp2040 } = createTimerTest();
      expect(rp2040.readUint32(DBGPAUSE)).toBe(0x7);
      rp2040.writeUint32(DBGPAUSE, 0);
      expect(rp2040.readUint32(DBGPAUSE)).toBe(0x1);
      rp2040.writeUint32(DBGPAUSE, 0x4);
      expect(rp2040.readUint32(DBGPAUSE)).toBe(0x5);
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
