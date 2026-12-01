import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { SimulationClock } from '../clock/simulation-clock.js';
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

// MockClock.advance()는 현재 시각을 한 번 더 더하므로(advance(12) 후 advance(17) → 41µs)
// 여러 번 진행하는 테스트는 SimulationClock.tick()으로 상대 시간을 진행한다.
function createTimerTest() {
  const clock = new SimulationClock();
  const rp2040 = new RP2040(clock);
  const advanceMicros = (micros: number) => clock.tick(micros * 1000);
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
      expect(rp2040.core.pendingInterrupts).toBe(0);
      // Enable the interrupts for all alarms
      rp2040.writeUint32(INTE, 0xff);
      expect(rp2040.readUint32(INTS)).toEqual(0x8);
      expect(rp2040.core.pendingInterrupts).toBe(0x8);
      expect(rp2040.core.interruptsUpdated).toEqual(true);
      // Clear the alarm's interrupt
      rp2040.writeUint32(INTR_CLEAR, 0x8);
      expect(rp2040.readUint32(INTS)).toEqual(0);
      expect(rp2040.core.pendingInterrupts).toBe(0);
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
