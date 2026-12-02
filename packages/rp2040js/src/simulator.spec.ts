import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdCore1 } from '../test-utils/hold-core1.js';
import { Simulator } from './simulator.js';
import { opcodeNOP } from './utils/assembler.js';

const CLK_REF_CTRL = 0x40008030;
const CLK_REF_SRC_XOSC = 2;
const XOSC_NANOS_PER_CYCLE = 1e9 / 12_000_000;

function createSimulator() {
  const sim = new Simulator();
  const { rp2040 } = sim;
  for (let i = 0; i < 4; i++) {
    rp2040.writeUint16(0x20000000 + i * 2, opcodeNOP());
  }
  rp2040.core.PC = 0x20000000;
  return { sim, rp2040, clock: sim.clock };
}

// clk_ref를 XOSC(12 MHz)로 바꾸면 clk_sys도 12 MHz가 된다(CLK_SYS_CTRL 기본값이 clk_ref)
function switchClkSysToXosc(sim: Simulator) {
  sim.rp2040.writeUint32(CLK_REF_CTRL, CLK_REF_SRC_XOSC);
}

describe('Simulator 명령 실행 시간', () => {
  it('clk_sys가 12 MHz이면 NOP 1사이클이 83.333ns 걸린다', () => {
    const { sim, rp2040, clock } = createSimulator();
    switchClkSysToXosc(sim);
    expect(rp2040.clkSys).toEqual(12_000_000);
    clock.createAlarm(() => sim.stop()).schedule(1);
    sim.execute();
    expect(rp2040.core.cycles).toEqual(1);
    expect(clock.nanos).toBeCloseTo(XOSC_NANOS_PER_CYCLE, 6);
  });

  it('실행 도중 clk_sys가 바뀌면 다음 명령부터 새 주기로 계산한다', () => {
    const { sim, rp2040, clock } = createSimulator();
    // 첫 NOP(125 MHz, 8ns)가 끝나는 시점에 클럭을 바꾼다
    clock.createAlarm(() => switchClkSysToXosc(sim)).schedule(8);
    clock.createAlarm(() => sim.stop()).schedule(9);
    sim.execute();
    expect(rp2040.core.cycles).toEqual(2);
    expect(clock.nanos).toBeCloseTo(8 + XOSC_NANOS_PER_CYCLE, 6);
  });

  it('대기(WFI) 중 반복 예산도 clk_sys 사이클 기준으로 센다', () => {
    const { sim, rp2040, clock } = createSimulator();
    switchClkSysToXosc(sim);
    rp2040.core.waiting = true;
    // 12 MHz에서 50ms는 600,000사이클이라 예산(1,000,000) 안에 두 알람을 모두 지난다.
    // 125 MHz로 세면 첫 알람에서 예산을 넘겨 50ms에서 멈춘다.
    clock.createAlarm(() => {}).schedule(50e6);
    clock.createAlarm(() => {}).schedule(100e6);
    sim.execute();
    sim.stop();
    expect(clock.nanos).toEqual(100e6);
  });
});

// dormant 동안 execute()는 명령 실행과 시계 진행을 멈추고 setTimeout으로만 기다린다.
describe('Simulator dormant 대기', () => {
  const XOSC_CTRL = 0x40024000;
  const XOSC_DORMANT = 0x40024008;
  const DORMANT_COMA = 0x636f6d61;
  // GPIO10 EDGE_HIGH를 dormant_wake에 켠다(DORMANT_WAKE_INTE1, 표 316).
  const DORMANT_WAKE_INTE1 = 0x40014164;
  const GPIO10_EDGE_HIGH = 1 << 11;

  afterEach(() => {
    vi.useRealTimers();
  });

  /** clk_sys 근원이 XOSC이고 GPIO10 상승 에지로 깨우도록 준비한다. SDK sleep_run_from_xosc 뒤 상태다. */
  function createDormantSimulator() {
    const created = createSimulator();
    switchClkSysToXosc(created.sim);
    created.rp2040.writeUint32(XOSC_CTRL, (0xfab << 12) | 0xaa0);
    created.rp2040.writeUint32(DORMANT_WAKE_INTE1, GPIO10_EDGE_HIGH);
    return created;
  }

  it('dormant로 시작하면 명령을 실행하지 않고 시계와 알람을 멈춰 둔다', () => {
    vi.useFakeTimers();
    const { sim, rp2040, clock } = createDormantSimulator();
    let alarmFired = false;
    clock.createAlarm(() => (alarmFired = true)).schedule(8);
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    sim.execute();
    vi.advanceTimersByTime(100);
    expect(rp2040.core.cycles).toEqual(0);
    expect(clock.nanos).toEqual(0);
    expect(alarmFired).toEqual(false);
    expect(sim.executing).toEqual(true);
    sim.stop();
  });

  it('실행 중 dormant가 되면 진행 중이던 명령까지만 시계가 전진하고 멈춘다', () => {
    vi.useFakeTimers();
    const { sim, rp2040, clock } = createDormantSimulator();
    // 50ns 알람에서 coma를 쓴다. 알람을 부른 틱은 끝까지 진행하므로 NOP 한 개(12 MHz, 약 83ns)가 끝난 시점에서 멈춘다.
    clock.createAlarm(() => rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA)).schedule(50);
    sim.execute();
    vi.advanceTimersByTime(100);
    expect(rp2040.core.cycles).toEqual(1);
    expect(clock.nanos).toBeCloseTo(XOSC_NANOS_PER_CYCLE, 6);
    sim.stop();
  });

  it('깨어나면 실행을 이어가고 멈춰 있던 알람이 발화한다', () => {
    vi.useFakeTimers();
    const { sim, rp2040, clock } = createDormantSimulator();
    let alarmFired = false;
    clock.createAlarm(() => (alarmFired = true)).schedule(8);
    clock.createAlarm(() => sim.stop()).schedule(200);
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    sim.execute();
    vi.advanceTimersByTime(10);
    expect(alarmFired).toEqual(false);
    rp2040.gpio[10].setInputValue(true);
    vi.advanceTimersByTime(10);
    expect(alarmFired).toEqual(true);
    expect(rp2040.core.cycles).toBeGreaterThan(0);
    expect(sim.executing).toEqual(false);
  });

  it('dormant 중 stop()은 대기 타이머를 해제한다', () => {
    vi.useFakeTimers();
    const { sim, rp2040 } = createDormantSimulator();
    rp2040.writeUint32(XOSC_DORMANT, DORMANT_COMA);
    sim.execute();
    expect(vi.getTimerCount()).toEqual(1);
    sim.stop();
    expect(vi.getTimerCount()).toEqual(0);
    expect(sim.executing).toEqual(false);
  });
});

// 알람이 없고 코어가 진행할 수 없으면(WFI 대기, lockup) 시계를 진행할 수 없다.
// execute()는 dormant처럼 루프를 끝내고 setTimeout으로만 기다린다. 외부 입력이 코어를 풀면 다음 타이머 실행이 이어 간다.
// 가짜 타이머로 호스트 시간을 진행하므로 결과가 결정적이다.
describe('Simulator 알람 없는 대기', () => {
  const NVIC_ISER = 0xe000e100;
  const IO_BANK0_PROC0_INTE0 = 0x40014100;
  // GPIO0 EDGE_HIGH는 PROC0_INTE0의 bit 3이다(표 315).
  const GPIO0_EDGE_HIGH = 1 << 3;
  const IO_IRQ_BANK0 = 13;
  const HANDLER = 0x20000200;
  const BKPT = 0xbe00;
  const BRANCH_SELF = 0xe7fe; // b .

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * BKPT 처리기를 두고 리셋 벡터와 IO_BANK0 인터럽트 벡터가 처리기를 가리키게 한다.
   * 주 프로그램은 NOP 4개 뒤 `b .`에 머물러 처리기로 미끄러지지 않는다. 실행이 멈추면 처리기를 실행한 것이다.
   * 벡터 표는 VTOR 리셋값 0의 bootrom에 둔다.
   */
  function createIdleSimulator() {
    const created = createSimulator();
    const { rp2040 } = created;
    const vectors = new Uint32Array(16 + IO_IRQ_BANK0 + 1);
    vectors[0] = 0x20041f00; // 초기 SP
    vectors[1] = HANDLER | 1; // 리셋
    vectors[16 + IO_IRQ_BANK0] = HANDLER | 1;
    // loadBootrom()은 rp2040.reset()으로 리셋 벡터를 읽으므로 PC는 뒤에서 다시 둔다.
    rp2040.loadBootrom(vectors);
    // core1은 같은 가짜 벡터로 깨어나 처리기의 BKPT로 실행을 멈춘다. 이 스펙은 core0만 본다.
    holdCore1(rp2040);
    rp2040.writeUint16(HANDLER, BKPT);
    rp2040.writeUint16(0x20000008, BRANCH_SELF);
    rp2040.core.PC = 0x20000000;
    return { ...created, tick: vi.spyOn(created.clock, 'tick') };
  }

  it.each(['WFI 대기', 'lockup'] as const)(
    '%s 중 알람이 없으면 시계를 진행하지 않고 타이머로 양보한다',
    (state) => {
      vi.useFakeTimers();
      const { sim, rp2040, clock, tick } = createIdleSimulator();
      if (state === 'WFI 대기') {
        rp2040.core.waiting = true;
      } else {
        rp2040.core.lockedUp = true;
      }
      sim.execute();
      vi.advanceTimersByTime(10);
      // 바쁜 루프는 타이머 실행 한 번에 시계 진행을 100만 번 불렀다.
      expect(tick).not.toHaveBeenCalled();
      expect(clock.nanos).toEqual(0);
      expect(sim.executing).toEqual(true);
      expect(vi.getTimerCount()).toEqual(1);
      sim.stop();
      expect(vi.getTimerCount()).toEqual(0);
    },
  );

  // 0ns 알람은 nanosToNextAlarm이 0이라 알람 없음과 구분되지 않는다. hasAlarm으로 판정해야 울린다.
  it.each([0, 1000])(
    'WFI 대기로 양보하던 중 %dns 뒤 알람이 새로 생기면 다음 타이머 실행에서 그 시점까지 시계를 진행한다',
    (delayNanos) => {
      vi.useFakeTimers();
      const { sim, rp2040, clock, tick } = createIdleSimulator();
      rp2040.core.waiting = true;
      sim.execute();
      vi.advanceTimersByTime(10);
      const fired = vi.fn();
      clock.createAlarm(fired).schedule(delayNanos);
      vi.advanceTimersByTime(10);
      expect(fired).toHaveBeenCalledTimes(1);
      expect(clock.nanos).toEqual(delayNanos);
      // 알람까지 한 번만 건너뛰고, 알람이 다시 없으면 양보로 돌아간다.
      expect(tick).toHaveBeenCalledTimes(1);
      expect(sim.executing).toEqual(true);
      sim.stop();
    },
  );

  it('WFI 대기 중 GPIO 인터럽트가 들어오면 다음 타이머 실행에서 처리기를 실행한다', () => {
    vi.useFakeTimers();
    const { sim, rp2040 } = createIdleSimulator();
    rp2040.writeUint32(IO_BANK0_PROC0_INTE0, GPIO0_EDGE_HIGH);
    rp2040.writeUint32(NVIC_ISER, 1 << IO_IRQ_BANK0);
    rp2040.core.waiting = true;
    sim.execute();
    vi.advanceTimersByTime(10);
    expect(sim.executing).toEqual(true);
    rp2040.gpio[0].setInputValue(true);
    vi.advanceTimersByTime(10);
    // 처리기의 BKPT가 실행을 멈춘다.
    expect(sim.executing).toEqual(false);
    expect(rp2040.core.IPSR).toEqual(16 + IO_IRQ_BANK0);
  });

  it.each(['WFI 대기', 'lockup'] as const)(
    '%s 중 core.reset()을 부르면 다음 타이머 실행에서 리셋 벡터부터 실행한다',
    (state) => {
      vi.useFakeTimers();
      const { sim, rp2040 } = createIdleSimulator();
      if (state === 'WFI 대기') {
        rp2040.core.waiting = true;
      } else {
        rp2040.core.lockedUp = true;
      }
      sim.execute();
      vi.advanceTimersByTime(10);
      expect(sim.executing).toEqual(true);
      rp2040.core.reset();
      vi.advanceTimersByTime(10);
      // 리셋 벡터의 BKPT가 실행을 멈춘다.
      expect(sim.executing).toEqual(false);
    },
  );
});

describe('Simulator 실행 중 예외', () => {
  it('실행 루프에서 예외가 나면 멈춘 상태로 남고 다음 execute()로 다시 실행할 수 있다', () => {
    const { sim, rp2040 } = createSimulator();
    // NOP 4개 뒤에 제자리 분기(b .)를 두어 빈 메모리를 실행하지 않게 한다
    rp2040.writeUint16(0x20000008, 0xe7fe);
    let fail = true;
    sim.clock
      .createAlarm(() => {
        if (fail) {
          throw new Error('알람 처리 실패');
        }
      })
      .schedule(1000);
    expect(() => sim.execute()).toThrow('알람 처리 실패');
    expect(sim.executing).toBe(false);
    expect(sim.executeTimer).toBe(null);
    fail = false;
    sim.execute();
    expect(sim.executing).toBe(true);
    sim.stop();
  });
});

// 실제 시간 맞춤(realtime). 가상 시계가 실제 경과 시간을 앞서지 않는지 본다.
// 실제 시각은 wallClock을 바꿔 넣고, 실행 타이머는 가짜 타이머로 돌려 결과가 결정적이다.
describe('Simulator 실제 시간 맞춤(realtime)', () => {
  const MS = 1e6;

  afterEach(() => {
    vi.useRealTimers();
  });

  /** core0을 WFI로 재운 시뮬레이터. 실제 시각은 `wall.ms`다. bootrom이 없어 core1은 실행하지 않는다. */
  function createRealtimeSimulator() {
    vi.useFakeTimers();
    const created = createSimulator();
    const wall = { ms: 0 };
    created.sim.wallClock = () => wall.ms;
    created.sim.realtime = true;
    created.rp2040.core.waiting = true;
    return { ...created, wall };
  }

  /**
   * 실제 시각을 ms만큼 옮기며 실행 타이머를 돌린다.
   * 실제 실행 타이머는 수 ms마다 돈다. 한 번에 상한(50 ms)보다 크게 옮기면 넘은 시간을 버리므로 10 ms씩 나눈다.
   */
  function elapse(wall: { ms: number }, ms: number) {
    for (let left = ms; left > 0; left -= 10) {
      wall.ms += Math.min(10, left);
      vi.advanceTimersByTime(1);
    }
  }

  it('코어가 잠든 동안 시계를 다음 알람이 아니라 실제 경과 시간까지만 진행한다', () => {
    const { sim, clock, wall } = createRealtimeSimulator();
    const fired = vi.fn();
    clock.createAlarm(fired).schedule(1000 * MS);
    sim.execute();
    expect(clock.nanos).toEqual(0);
    elapse(wall, 100);
    expect(clock.nanos).toEqual(100 * MS);
    expect(fired).not.toHaveBeenCalled();
    elapse(wall, 900);
    expect(fired).toHaveBeenCalledTimes(1);
    expect(clock.nanos).toEqual(1000 * MS);
    sim.stop();
  });

  it('명령을 실행하는 동안에도 시계는 실제 경과 시간을 한 명령 넘게 앞서지 않는다', () => {
    const { sim, rp2040, clock, wall } = createRealtimeSimulator();
    rp2040.core.waiting = false;
    rp2040.writeUint16(0x20000000, 0xe7fe); // b .
    sim.execute();
    expect(clock.nanos).toEqual(0);
    elapse(wall, 0.001);
    // b는 125 MHz에서 2사이클(16 ns)이다
    expect(clock.nanos).toBeGreaterThanOrEqual(1000);
    expect(clock.nanos).toBeLessThan(1000 + 16);
    sim.stop();
  });

  it('실제 시각보다 realtimeMaxLagNanos 넘게 뒤처지면 넘은 시간을 버린다', () => {
    const { sim, clock, wall } = createRealtimeSimulator();
    expect(sim.realtimeMaxLagNanos).toEqual(50 * MS);
    clock.createAlarm(() => {}).schedule(30 * MS);
    sim.execute();
    // 실행 타이머가 1초 동안 돌지 못한 경우다(탭이 가려진 브라우저 등)
    wall.ms += 1000;
    vi.advanceTimersByTime(1);
    expect(clock.nanos).toEqual(50 * MS);
    elapse(wall, 10);
    expect(clock.nanos).toEqual(60 * MS);
    sim.stop();
  });

  it('멈췄다가 다시 실행하면 멈춘 동안의 실제 시간을 따라잡지 않는다', () => {
    const { sim, clock, wall } = createRealtimeSimulator();
    sim.execute();
    elapse(wall, 10);
    expect(clock.nanos).toEqual(10 * MS);
    sim.stop();
    wall.ms += 5000;
    sim.execute();
    expect(clock.nanos).toEqual(10 * MS);
    elapse(wall, 5);
    expect(clock.nanos).toEqual(15 * MS);
    sim.stop();
  });

  it('실행 중에 realtime을 켜면 켠 시점부터 실제 시간에 맞춘다', () => {
    const { sim, clock, wall } = createRealtimeSimulator();
    sim.realtime = false;
    sim.execute();
    wall.ms = 1000;
    sim.realtime = true;
    const fired = vi.fn();
    clock.createAlarm(fired).schedule(1000 * MS);
    elapse(wall, 100);
    expect(clock.nanos).toEqual(100 * MS);
    expect(fired).not.toHaveBeenCalled();
    sim.stop();
  });

  it('realtime이 꺼져 있으면 wallClock을 읽지 않고 잠든 동안 다음 알람으로 건너뛴다', () => {
    const { sim, clock } = createRealtimeSimulator();
    sim.realtime = false;
    const wallClock = vi.fn(() => 0);
    sim.wallClock = wallClock;
    clock.createAlarm(() => {}).schedule(1000 * MS);
    sim.execute();
    expect(clock.nanos).toEqual(1000 * MS);
    expect(wallClock).not.toHaveBeenCalled();
    sim.stop();
  });
});
