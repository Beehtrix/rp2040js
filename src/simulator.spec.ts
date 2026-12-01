import { describe, expect, it } from 'vitest';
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
