import { afterEach, describe, expect, it, vi } from 'vitest';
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
