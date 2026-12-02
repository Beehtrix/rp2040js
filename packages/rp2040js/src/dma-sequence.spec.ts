// DMASequence의 상태 전이를 가상 시계(MockClock)와 가짜 콜백으로 확인한다.
// 채널·버스 없이 `moveOne`·`nextDelay`·`onComplete`·`enabled`만 가짜로 둔다. Vitest의 Node 환경에서 실행한다.
import { describe, expect, it } from 'vitest';
import { MockClock } from './clock/mock-clock.js';
import { DMASequence } from './dma-sequence.js';

/** 시퀀스와 가짜 콜백의 기록을 만든다. `delay`는 `nextDelay`가 돌려줄 값(ns)이다. */
function setup({ delay = 1000 as number | null, enabled = true } = {}) {
  const clock = new MockClock();
  const state = {
    delay,
    enabled,
    log: [] as string[],
    busyAtComplete: undefined as boolean | undefined,
    // 전송 중에 할 일. 채널이 전송 중 자기 레지스터를 쓰는 경우를 흉내 낸다.
    onMove: undefined as (() => void) | undefined,
    // moveOne이 돌려줄 성공 여부. false이면 채널이 버스 오류를 만난 것이다.
    moveResult: true,
  };
  const sequence: DMASequence = new DMASequence({
    clock,
    enabled: () => state.enabled,
    moveOne: () => {
      state.log.push('move');
      state.onMove?.();
      return state.moveResult;
    },
    nextDelay: () => state.delay,
    onComplete: () => {
      state.busyAtComplete = sequence.busy;
      state.log.push('complete');
    },
  });
  return { clock, sequence, state };
}

describe('DMASequence: 시작과 완료', () => {
  it('시작하면 BUSY가 켜지고 첫 전송은 nextDelay만큼 뒤에 일어난다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(2);
    expect(sequence.busy).toBe(true);
    expect(sequence.remaining).toBe(2);
    clock.advance(0.9);
    expect(state.log).toEqual([]);
    clock.advance(0.1);
    expect(state.log).toEqual(['move']);
    expect(sequence.remaining).toBe(1);
  });

  it('마지막 전송을 마치면 BUSY를 끈 뒤에 onComplete를 부른다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(2);
    clock.advance(2);
    expect(state.log).toEqual(['move', 'move', 'complete']);
    expect(state.busyAtComplete).toBe(false);
    expect(sequence.busy).toBe(false);
    expect(sequence.remaining).toBe(0);
  });

  it('EN이 꺼져 있으면 시작하지 않는다', () => {
    const { clock, sequence, state } = setup({ enabled: false });
    sequence.start(2);
    clock.advance(10);
    expect(sequence.busy).toBe(false);
    expect(state.log).toEqual([]);
  });

  it('이미 BUSY이면 다시 시작해도 남은 전송 수를 바꾸지 않는다', () => {
    const { clock, sequence } = setup();
    sequence.start(3);
    clock.advance(1);
    sequence.start(10);
    expect(sequence.remaining).toBe(2);
  });
});

describe('DMASequence: 일시정지와 DREQ 대기', () => {
  it('nextDelay가 null이면 알람을 걸지 않고 reschedule이 전송을 이어 간다', () => {
    const { clock, sequence, state } = setup({ delay: null });
    sequence.start(1);
    clock.advance(100);
    expect(state.log).toEqual([]);
    expect(sequence.busy).toBe(true);
    state.delay = 0; // DREQ가 올랐다
    sequence.reschedule();
    clock.advance(0);
    expect(state.log).toEqual(['move', 'complete']);
  });

  it('EN을 끄면 BUSY는 유지한 채 전송을 멈추고, 다시 켜면 이어서 전송한다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(2);
    clock.advance(1);
    state.enabled = false;
    sequence.reschedule();
    clock.advance(100);
    expect(state.log).toEqual(['move']);
    expect(sequence.busy).toBe(true);
    state.enabled = true;
    sequence.reschedule();
    clock.advance(1);
    expect(state.log).toEqual(['move', 'move', 'complete']);
  });
});

describe('DMASequence: 중단과 리셋', () => {
  it('abort하면 BUSY가 꺼지고 남은 전송을 하지 않으며 onComplete를 부르지 않는다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    clock.advance(1);
    sequence.abort();
    clock.advance(100);
    expect(sequence.busy).toBe(false);
    expect(state.log).toEqual(['move']);
  });

  it('reset하면 알람을 지우고 Idle로 돌아가 남은 전송 수가 0이다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    sequence.reset();
    clock.advance(100);
    expect(sequence.busy).toBe(false);
    expect(sequence.remaining).toBe(0);
    expect(state.log).toEqual([]);
  });
});

// 알람은 "BUSY이고 EN이 켜졌고 남은 전송 수가 1 이상"일 때만 건다. 길이 0 시퀀스만 완료용 알람을 0 ns 뒤로 건다.
describe('DMASequence: 길이 0 시퀀스', () => {
  it('길이 0으로 시작하면 같은 호출에서는 BUSY이고 0 ns 뒤 전송 없이 완료한다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(0);
    expect(sequence.busy).toBe(true);
    expect(state.log).toEqual([]);
    clock.advance(0);
    expect(state.log).toEqual(['complete']);
    expect(state.busyAtComplete).toBe(false);
    expect(sequence.busy).toBe(false);
  });

  it('길이 0 시퀀스도 EN을 끄면 완료하지 않고 BUSY를 유지하며, 다시 켜면 완료한다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(0);
    state.enabled = false;
    sequence.reschedule();
    clock.advance(10);
    expect(sequence.busy).toBe(true);
    expect(state.log).toEqual([]);
    state.enabled = true;
    sequence.reschedule();
    clock.advance(0);
    expect(state.log).toEqual(['complete']);
  });

  it('완료한 뒤 reschedule을 불러도 전송하지 않고 남은 전송 수가 0이다', () => {
    const { clock, sequence, state } = setup({ delay: 0 });
    sequence.start(0);
    clock.advance(0);
    sequence.reschedule();
    clock.advance(10);
    expect(state.log).toEqual(['complete']);
    expect(sequence.remaining).toBe(0);
  });
});

describe('DMASequence: 알람 조건', () => {
  it('Idle에서 reschedule을 불러도 전송하지 않는다', () => {
    const { clock, sequence, state } = setup({ delay: 0 });
    sequence.reschedule();
    clock.advance(10);
    expect(state.log).toEqual([]);
    expect(sequence.remaining).toBe(0);
  });

  it('EN이 꺼진 채 reschedule을 불러도 이미 걸린 알람을 지운다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(2);
    state.enabled = false;
    sequence.reschedule();
    clock.advance(10);
    expect(state.log).toEqual([]);
  });

  it('nextDelay가 null로 바뀌면 이미 걸린 알람을 지우고 DREQ를 기다린다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(2);
    clock.advance(0.5);
    state.delay = null;
    sequence.reschedule();
    clock.advance(10);
    expect(state.log).toEqual([]);
    expect(sequence.busy).toBe(true);
  });

  it('남은 전송 수는 음수가 되지 않는다', () => {
    const { clock, sequence, state } = setup({ delay: 0 });
    sequence.start(1);
    clock.advance(0);
    for (let i = 0; i < 3; i++) {
      sequence.reschedule();
      clock.advance(1);
    }
    expect(state.log).toEqual(['move', 'complete']);
    expect(sequence.remaining).toBe(0);
  });
});

describe('DMASequence: 전송 중 상태 변경', () => {
  it('abort는 남은 전송 수를 0으로 지운다', () => {
    const { clock, sequence } = setup();
    sequence.start(3);
    clock.advance(1);
    expect(sequence.remaining).toBe(2);
    sequence.abort();
    expect(sequence.remaining).toBe(0);
  });

  it('전송 중에 abort하면 카운터를 줄이거나 완료를 알리지 않는다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(1);
    state.onMove = () => sequence.abort();
    clock.advance(1);
    expect(state.log).toEqual(['move']);
    expect(sequence.busy).toBe(false);
    expect(sequence.remaining).toBe(0);
  });

  it('전송 중에 EN이 꺼지면 다음 전송을 예약하지 않고 BUSY를 유지한다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.onMove = () => {
      state.enabled = false;
    };
    clock.advance(10);
    expect(state.log).toEqual(['move']);
    expect(sequence.busy).toBe(true);
    expect(sequence.remaining).toBe(2);
  });

  it('마지막 전송 중에 EN이 꺼져도 시퀀스는 완료한다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(1);
    state.onMove = () => {
      state.enabled = false;
    };
    clock.advance(1);
    expect(state.log).toEqual(['move', 'complete']);
  });

  // 채널의 전송이 RESETS에 써서 DMA 블록을 리셋하는 경우다.
  it('전송 중에 reset하면 남은 전송 수가 0이고 완료를 알리지 않는다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(1);
    state.onMove = () => sequence.reset();
    clock.advance(10);
    expect(state.log).toEqual(['move']);
    expect(sequence.remaining).toBe(0);
    expect(sequence.busy).toBe(false);
  });

  // 전송 중 중단 뒤 다시 시작한 시퀀스는 새 시퀀스다. 중단 전에 하던 전송은 새 시퀀스의 전송으로 세지 않는다.
  it('전송 중에 중단하고 길이 0으로 다시 시작하면 남은 전송 수가 음수가 되지 않고 완료는 한 번이다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.onMove = () => {
      state.onMove = undefined;
      sequence.abort();
      sequence.start(0);
    };
    clock.advance(1);
    expect(sequence.remaining).toBe(0);
    clock.advance(10);
    expect(state.log).toEqual(['move', 'complete']);
    expect(sequence.remaining).toBe(0);
    expect(sequence.busy).toBe(false);
  });

  it('전송 중에 중단하고 길이 N으로 다시 시작하면 새 시퀀스가 N번 전송한 뒤 한 번 완료한다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.onMove = () => {
      state.onMove = undefined;
      sequence.abort();
      sequence.start(2);
    };
    clock.advance(1);
    expect(sequence.remaining).toBe(2);
    clock.advance(10);
    expect(state.log).toEqual(['move', 'move', 'move', 'complete']);
    expect(sequence.busy).toBe(false);
  });

  // 채널이 전송 중 자기 CTRL을 다시 쓰거나 같은 DREQ가 오르면 moveOne 안에서 reschedule이 불린다.
  it('마지막 전송 중에 reschedule이 불려도 완료는 한 번만 일어난다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(1);
    state.onMove = () => sequence.reschedule();
    clock.advance(10);
    expect(state.log).toEqual(['move', 'complete']);
    expect(sequence.busy).toBe(false);
  });
});

// moveOne이 false를 돌려주면 채널이 버스 오류로 그 전송을 하지 못한 것이다.
// 시퀀스는 오류라는 개념을 모른다. 개수를 줄이지 않고 멈출 뿐이다. 오류 비트와 인터럽트는 채널이 올린다.
describe('DMASequence: moveOne이 false를 돌려줄 때', () => {
  it('개수를 줄이지 않고 BUSY를 끄며 onComplete를 부르지 않는다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.moveResult = false;
    clock.advance(1);
    expect(state.log).toEqual(['move']);
    expect(sequence.busy).toBe(false);
    expect(sequence.remaining).toBe(3);
  });

  it('멈춘 뒤에는 알람이 남지 않아 더 전송하지 않는다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.moveResult = false;
    clock.advance(100);
    expect(state.log).toEqual(['move']);
    expect(clock.hasAlarm).toBe(false);
  });

  it('마지막 전송이 실패해도 완료하지 않는다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(1);
    state.moveResult = false;
    clock.advance(10);
    expect(state.log).toEqual(['move']);
    expect(sequence.busy).toBe(false);
    expect(sequence.remaining).toBe(1);
  });

  it('전송 중에 reschedule이 걸어 둔 알람도 지우고 멈춘다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.moveResult = false;
    state.onMove = () => sequence.reschedule();
    clock.advance(100);
    expect(state.log).toEqual(['move']);
    expect(clock.hasAlarm).toBe(false);
  });

  it('멈춘 뒤 reschedule을 불러도 다시 전송하지 않는다', () => {
    const { clock, sequence, state } = setup({ delay: 0 });
    sequence.start(3);
    state.moveResult = false;
    clock.advance(0);
    sequence.reschedule();
    clock.advance(10);
    expect(state.log).toEqual(['move']);
    expect(sequence.busy).toBe(false);
  });

  it('멈춘 뒤 start하면 새 시퀀스가 새 개수로 시작해 완료까지 간다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.moveResult = false;
    clock.advance(1);
    state.moveResult = true;
    sequence.start(2);
    expect(sequence.busy).toBe(true);
    expect(sequence.remaining).toBe(2);
    clock.advance(10);
    expect(state.log).toEqual(['move', 'move', 'move', 'complete']);
    expect(sequence.remaining).toBe(0);
  });

  it('멈춘 뒤 abort하면 남은 개수를 0으로 지운다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.moveResult = false;
    clock.advance(1);
    sequence.abort();
    expect(sequence.remaining).toBe(0);
    expect(sequence.busy).toBe(false);
  });

  // 세대 규칙: 전송 중에 시퀀스가 바뀌었으면 이 전송은 옛 시퀀스의 것이다. 실패여도 새 시퀀스를 건드리지 않는다.
  it('전송 중에 중단하고 새로 시작한 뒤 false를 돌려줘도 새 시퀀스는 그대로 진행한다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.moveResult = false;
    state.onMove = () => {
      state.onMove = undefined;
      state.moveResult = true;
      sequence.abort();
      sequence.start(2);
      state.moveResult = false;
    };
    clock.advance(1);
    expect(sequence.busy).toBe(true);
    expect(sequence.remaining).toBe(2);
    state.moveResult = true;
    clock.advance(10);
    expect(state.log).toEqual(['move', 'move', 'move', 'complete']);
  });

  it('전송 중에 reset한 뒤 false를 돌려줘도 Idle이고 개수는 0이다', () => {
    const { clock, sequence, state } = setup();
    sequence.start(3);
    state.moveResult = false;
    state.onMove = () => sequence.reset();
    clock.advance(1);
    expect(sequence.busy).toBe(false);
    expect(sequence.remaining).toBe(0);
    expect(clock.hasAlarm).toBe(false);
  });
});
