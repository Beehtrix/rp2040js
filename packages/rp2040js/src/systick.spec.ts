// SysTick 모듈의 카운터, 만료, 레지스터 규칙을 가상 시계로 확인한다.
// 기준 tick 공급원은 박자 생성기 없이 가짜로 둔다. 기본은 1 MHz라 MockClock.advance(1)이 1 tick이고,
// 프로세서 클록은 별도 주파수로 둔다. 규칙은 docs/design/13-systick.md에 있다.
import { describe, expect, it } from 'vitest';
import type { IClock } from './clock/clock.js';
import { MockClock } from './clock/mock-clock.js';
import { SysTick, SYSTICK_CALIB } from './systick.js';
import type { TickSource } from './tick-generator.js';

const ENABLE = 1 << 0;
const TICKINT = 1 << 1;
const CLKSOURCE = 1 << 2;
const COUNTFLAG = 1 << 16;

const REFERENCE_HZ = 1_000_000;
const PROCESSOR_HZ = 125_000_000;

/**
 * 시계에 맞춰 정수 tick을 세는 가짜 기준 tick 공급원. 주파수 0은 정지다.
 * `setFrequency`는 그때까지 센 tick을 남기고 새 주파수로 이어 센 뒤 리스너에 알린다.
 */
class FakeTickSource implements TickSource {
  private readonly listeners = new Set<() => void>();
  private baseTicks = 0;
  private baseNanos: number;

  constructor(
    private readonly clock: IClock,
    private hz: number,
  ) {
    this.baseNanos = clock.nanos;
  }

  get ticks() {
    // 1e-9 tick의 오차는 부동소수점 때문이라 같은 tick으로 본다
    return (
      this.baseTicks + Math.floor(((this.clock.nanos - this.baseNanos) * this.hz) / 1e9 + 1e-9)
    );
  }

  nanosUntilTick(n: number) {
    if (this.hz === 0) {
      return Infinity;
    }
    const dueNanos = this.baseNanos + ((n - this.baseTicks) * 1e9) / this.hz;
    return Math.max(0, dueNanos - this.clock.nanos);
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setFrequency(hz: number) {
    this.baseTicks = this.ticks;
    this.baseNanos = this.clock.nanos;
    this.hz = hz;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/** 기준 tick 1 MHz, 프로세서 클록 125 MHz인 SysTick을 만든다. 예외 콜백 호출 횟수를 센다. */
function createSysTick(referenceHz = REFERENCE_HZ, processorHz = PROCESSOR_HZ) {
  const clock = new MockClock();
  const reference = new FakeTickSource(clock, referenceHz);
  const state = { exceptions: 0 };
  const systick = new SysTick({
    clock,
    reference,
    processorFrequency: processorHz,
    onException: () => state.exceptions++,
  });
  return { clock, reference, systick, state };
}

/** RVR와 CVR를 정하고 기준 tick으로 켠다. CVR 쓰기는 값을 무시하므로 CVR은 0이다. */
function start(systick: SysTick, reload: number, flags = ENABLE | TICKINT) {
  systick.writeRvr(reload);
  systick.writeCvr(0);
  systick.writeCsr(flags);
}

describe('SysTick 리셋값', () => {
  it('CSR 0, RVR·CVR 0xffffff, CALIB 0x0000270f이고 알람이 없다', () => {
    const { clock, systick } = createSysTick();
    expect(systick.readCsr()).toBe(0);
    expect(systick.readRvr()).toBe(0xffffff);
    expect(systick.readCvr()).toBe(0xffffff);
    expect(systick.readCalib()).toBe(SYSTICK_CALIB);
    expect(SYSTICK_CALIB).toBe(0x0000270f);
    expect(clock.hasAlarm).toBe(false);
  });

  it('reset()은 켜 둔 카운터와 COUNTFLAG와 알람을 지운다', () => {
    const { clock, systick, state } = createSysTick();
    start(systick, 9);
    clock.advance(10);
    expect(state.exceptions).toBe(1);

    systick.reset();

    expect(clock.hasAlarm).toBe(false);
    expect(systick.readCsr()).toBe(0);
    expect(systick.readRvr()).toBe(0xffffff);
    expect(systick.readCvr()).toBe(0xffffff);
    clock.advance(100);
    expect(systick.readCvr()).toBe(0xffffff);
    expect(state.exceptions).toBe(1);
  });
});

describe('SysTick 카운트다운', () => {
  it('켜지 않으면 CVR이 줄지 않는다', () => {
    const { clock, systick } = createSysTick();
    clock.advance(100);
    expect(systick.readCvr()).toBe(0xffffff);
  });

  it('켜면 기준 tick마다 CVR이 1씩 준다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE);
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 10);
  });

  it('ENABLE을 끄면 CVR이 그 값에서 멈추고 다시 켜면 이어서 센다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE);
    clock.advance(10);
    systick.writeCsr(0);
    clock.advance(1000);
    expect(systick.readCvr()).toBe(0xffffff - 10);
    expect(clock.hasAlarm).toBe(false);

    systick.writeCsr(ENABLE);
    clock.advance(5);
    expect(systick.readCvr()).toBe(0xffffff - 15);
  });
});

describe('SysTick 만료', () => {
  it('CVR이 1에서 0이 되는 tick에 COUNTFLAG를 세우고 예외를 낸다', () => {
    const { clock, systick, state } = createSysTick();
    systick.writeRvr(100);
    systick.writeCvr(0);
    systick.writeCsr(ENABLE | TICKINT);
    // CVR 0에서 켜면 첫 tick에 RVR을 싣고, RVR tick을 더 세어 0이 된다
    clock.advance(100);
    expect(state.exceptions).toBe(0);
    expect(systick.readCvr()).toBe(1);
    clock.advance(1);
    expect(state.exceptions).toBe(1);
    expect(systick.readCvr()).toBe(0);
    expect(systick.readCsr() & COUNTFLAG).toBe(COUNTFLAG);
  });

  it('CVR 0에서 RVR로 재장전하는 tick에는 COUNTFLAG와 예외가 없다', () => {
    const { clock, systick, state } = createSysTick();
    start(systick, 50);
    clock.advance(1);
    expect(systick.readCvr()).toBe(50);
    expect(systick.readCsr() & COUNTFLAG).toBe(0);
    expect(state.exceptions).toBe(0);
  });

  it('CVR이 N인 채 켜면 N tick 뒤에 처음 만료하고 그 전에는 만료하지 않는다', () => {
    const { clock, systick, state } = createSysTick();
    // CVR을 0xffffff에서 줄여 3으로 맞추는 대신 RVR 3으로 한 주기를 돌려 CVR 3 상태를 만든다
    systick.writeRvr(3);
    systick.writeCvr(0);
    systick.writeCsr(ENABLE | TICKINT);
    clock.advance(1);
    expect(systick.readCvr()).toBe(3);
    systick.writeCsr(0);
    systick.writeCsr(ENABLE | TICKINT);

    clock.advance(2);
    expect(state.exceptions).toBe(0);
    expect(systick.readCsr() & COUNTFLAG).toBe(0);
    clock.advance(1);
    expect(state.exceptions).toBe(1);
    expect(systick.readCsr() & COUNTFLAG).toBe(COUNTFLAG);
  });

  it('주기는 RVR + 1 tick이다', () => {
    const { clock, systick, state } = createSysTick();
    start(systick, 9);
    // CVR 0에서 켠 첫 만료는 RVR + 1 = 10 tick 뒤다(가정)
    clock.advance(9);
    expect(state.exceptions).toBe(0);
    clock.advance(1);
    expect(state.exceptions).toBe(1);
    // 이후 10 tick마다 만료한다
    clock.advance(9);
    expect(state.exceptions).toBe(1);
    clock.advance(1);
    expect(state.exceptions).toBe(2);
    clock.advance(10);
    expect(state.exceptions).toBe(3);
  });

  it('여러 주기를 한 번에 건너뛰어도 CVR은 그 시각의 값이다', () => {
    const { clock, systick } = createSysTick();
    start(systick, 9);
    clock.advance(10 * 7 + 4);
    // 0에서 재장전한 뒤 4 tick: 9, 8, 7, 6
    expect(systick.readCvr()).toBe(6);
  });

  it('TICKINT가 꺼져 있으면 COUNTFLAG만 세우고 예외를 내지 않는다', () => {
    const { clock, systick, state } = createSysTick();
    start(systick, 4, ENABLE);
    clock.advance(5);
    expect(state.exceptions).toBe(0);
    expect(systick.readCsr()).toBe(COUNTFLAG | ENABLE);
  });

  it('만료 여러 번을 COUNTFLAG를 읽지 않고 지나가도 COUNTFLAG는 켜진 채다', () => {
    const { clock, systick } = createSysTick();
    start(systick, 4, ENABLE);
    clock.advance(5 * 3);
    expect(systick.readCsr() & COUNTFLAG).toBe(COUNTFLAG);
  });

  it('CSR을 읽으면 COUNTFLAG가 지워진다', () => {
    const { clock, systick } = createSysTick();
    start(systick, 4, ENABLE);
    clock.advance(5);
    expect(systick.readCsr()).toBe(COUNTFLAG | ENABLE);
    expect(systick.readCsr()).toBe(ENABLE);
  });

  it('CSR에 COUNTFLAG를 써도 값은 바뀌지 않는다', () => {
    const { clock, systick } = createSysTick();
    start(systick, 4, ENABLE);
    clock.advance(5);
    systick.writeCsr(ENABLE | COUNTFLAG);
    expect(systick.readCsr()).toBe(COUNTFLAG | ENABLE);

    systick.writeCsr(ENABLE | COUNTFLAG);
    expect(systick.readCsr()).toBe(ENABLE);
  });

  it('TICKINT를 켜고 끄는 일은 카운터 위상을 바꾸지 않는다', () => {
    const { clock, systick, state } = createSysTick();
    start(systick, 9, ENABLE);
    clock.advance(5);
    systick.writeCsr(ENABLE | TICKINT);
    clock.advance(5);
    expect(state.exceptions).toBe(1);
  });
});

describe('SysTick CVR 쓰기', () => {
  it('쓴 값과 관계없이 CVR을 0으로 만든다', () => {
    const { systick } = createSysTick();
    systick.writeCvr(0x123456);
    expect(systick.readCvr()).toBe(0);
  });

  it('COUNTFLAG를 지운다', () => {
    const { clock, systick } = createSysTick();
    start(systick, 4, ENABLE);
    clock.advance(5);
    systick.writeCvr(1);
    expect(systick.readCsr() & COUNTFLAG).toBe(0);
  });

  it('도는 중에 쓰면 다음 tick에 RVR을 싣고 RVR + 1 tick 뒤에 만료한다', () => {
    const { clock, systick, state } = createSysTick();
    start(systick, 9);
    clock.advance(4);
    systick.writeCvr(0);
    clock.advance(9);
    expect(state.exceptions).toBe(0);
    clock.advance(1);
    expect(state.exceptions).toBe(1);
  });
});

describe('SysTick RVR', () => {
  it('24비트로 잘라 저장한다', () => {
    const { systick } = createSysTick();
    systick.writeRvr(0xff123456);
    expect(systick.readRvr()).toBe(0x123456);
  });

  it('도는 중에 바꿔도 진행 중인 주기는 그대로이고 다음 재장전부터 적용한다', () => {
    const { clock, systick, state } = createSysTick();
    start(systick, 9);
    clock.advance(10 + 4);
    // 두 번째 주기의 4번째 tick이라 CVR은 6이다
    expect(systick.readCvr()).toBe(6);

    systick.writeRvr(19);
    expect(systick.readCvr()).toBe(6);
    clock.advance(6);
    expect(state.exceptions).toBe(2);
    // 0에서 재장전할 때 새 RVR을 싣는다
    clock.advance(1);
    expect(systick.readCvr()).toBe(19);
    // 만료에서 만료까지 새 주기 RVR + 1 = 20 tick이다. 재장전 tick 뒤 CVR 19가 18 tick 지나 1이 된다
    clock.advance(18);
    expect(state.exceptions).toBe(2);
    expect(systick.readCvr()).toBe(1);
    clock.advance(1);
    expect(state.exceptions).toBe(3);
  });

  it('RVR이 0이던 카운터의 RVR을 올리면 올린 시점부터 RVR + 1 tick 뒤에 만료한다', () => {
    const { clock, systick, state } = createSysTick();
    systick.writeRvr(0);
    systick.writeCvr(0);
    systick.writeCsr(ENABLE | TICKINT);
    clock.advance(100);
    expect(state.exceptions).toBe(0);

    systick.writeRvr(4);
    clock.advance(4);
    expect(state.exceptions).toBe(0);
    clock.advance(1);
    expect(state.exceptions).toBe(1);
  });

  it('RVR이 0이면 CVR 0에서 이벤트가 없고 알람도 잡지 않는다', () => {
    const { clock, systick, state } = createSysTick();
    systick.writeRvr(0);
    systick.writeCvr(0);
    systick.writeCsr(ENABLE | TICKINT);
    expect(clock.hasAlarm).toBe(false);
    clock.advance(1000);
    expect(state.exceptions).toBe(0);
    expect(systick.readCvr()).toBe(0);
    expect(systick.readCsr() & COUNTFLAG).toBe(0);
  });

  it('RVR이 0이어도 CVR이 내려와 1에서 0이 될 때 한 번 만료하고 그 뒤에는 없다', () => {
    const { clock, systick, state } = createSysTick();
    systick.writeCsr(ENABLE | TICKINT);
    clock.advance(1);
    systick.writeRvr(0);
    // CVR은 0xffffff - 1이다. 0까지 내려갈 때까지 센다
    clock.advance(0xffffff - 2);
    expect(state.exceptions).toBe(0);
    clock.advance(1);
    expect(state.exceptions).toBe(1);
    clock.advance(1000);
    expect(state.exceptions).toBe(1);
    expect(systick.readCvr()).toBe(0);
  });
});

describe('SysTick 클록 선택', () => {
  it('CLKSOURCE=1이면 프로세서 클록으로 센다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE | CLKSOURCE);
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 10 * 125);
  });

  it('CLKSOURCE=0이면 프로세서 클록이 바뀌어도 기준 tick으로 센다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE);
    systick.processorFrequency = 200_000_000;
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 10);
  });

  it('CLKSOURCE=0이면 기준 tick 공급원의 정수 tick으로 센다', () => {
    const { clock, systick } = createSysTick(2_000_000);
    systick.writeCsr(ENABLE);
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 20);
  });

  it('기준 tick이 정수 나노초가 아니어도 공급원이 센 tick만큼만 센다', () => {
    // 3 MHz는 tick 하나가 333.33 ns다
    const { clock, systick } = createSysTick(3_000_000);
    systick.writeCsr(ENABLE);
    clock.tick(999);
    expect(systick.readCvr()).toBe(0xffffff - 2);
    clock.tick(1);
    expect(systick.readCvr()).toBe(0xffffff - 3);
  });

  it('기준 tick의 속도가 바뀌면 센 tick은 두고 새 속도로 이어서 센다', () => {
    const { clock, reference, systick } = createSysTick();
    systick.writeCsr(ENABLE);
    clock.advance(10);
    reference.setFrequency(500_000);
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 10 - 5);
  });

  it('기준 tick의 속도가 바뀌면 만료 알람을 새 속도로 다시 잡는다', () => {
    const { clock, reference, systick, state } = createSysTick();
    start(systick, 9);
    clock.advance(4);
    reference.setFrequency(500_000);
    // 남은 CVR 6 tick은 12 µs다
    clock.advance(11);
    expect(state.exceptions).toBe(0);
    clock.advance(1);
    expect(state.exceptions).toBe(1);
  });

  it('기준 tick이 멈추면 CVR이 서고 알람이 없다. 다시 돌면 이어서 센다', () => {
    const { clock, reference, systick, state } = createSysTick();
    start(systick, 9);
    clock.advance(4);
    reference.setFrequency(0);
    expect(clock.hasAlarm).toBe(false);
    clock.advance(1000);
    expect(systick.readCvr()).toBe(6);
    expect(state.exceptions).toBe(0);

    reference.setFrequency(REFERENCE_HZ);
    clock.advance(5);
    expect(state.exceptions).toBe(0);
    clock.advance(1);
    expect(state.exceptions).toBe(1);
  });

  it('CLKSOURCE=1이면 기준 tick이 멈춰도 프로세서 클록으로 센다', () => {
    const { clock, reference, systick } = createSysTick();
    systick.writeCsr(ENABLE | CLKSOURCE);
    reference.setFrequency(0);
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 10 * 125);
  });

  it('CLKSOURCE=0이면 ENABLE을 켠 시각과 관계없이 기준 tick 경계에서 센다', () => {
    const { clock, systick } = createSysTick();
    clock.tick(500);
    systick.writeCsr(ENABLE);
    // 켠 시각의 1 tick 미만 경과를 버리지 않는다. 첫 tick은 1000 ns의 기준 tick 경계다
    clock.tick(500);
    expect(systick.readCvr()).toBe(0xffffff - 1);
  });

  it('CLKSOURCE=1에서 0으로 바꾸면 다음 기준 tick 경계부터 센다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE | CLKSOURCE);
    // 125 MHz로 500 ns는 62.5 tick이라 62 tick이다
    clock.tick(500);
    systick.writeCsr(ENABLE);
    clock.tick(500);
    expect(systick.readCvr()).toBe(0xffffff - 62 - 1);
  });

  it('CLKSOURCE=1이면 기준 tick의 속도가 바뀌어도 프로세서 클록 주기로 만료한다', () => {
    const { clock, reference, systick, state } = createSysTick();
    start(systick, 124, ENABLE | TICKINT | CLKSOURCE);
    reference.setFrequency(500_000);
    // RVR + 1 = 125 tick은 프로세서 클록 125 MHz로 1 µs다
    clock.advance(1);
    expect(state.exceptions).toBe(1);
  });

  it('CLKSOURCE=0일 때 바뀐 프로세서 클록은 CLKSOURCE=1로 바꾼 뒤부터 쓴다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE);
    systick.processorFrequency = 200_000_000;
    systick.writeCsr(ENABLE | CLKSOURCE);
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 10 * 200);
  });

  it('CLKSOURCE=1에서 프로세서 클록이 바뀌면 그때의 CVR에서 새 주파수로 이어서 센다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE | CLKSOURCE);
    clock.advance(10);
    systick.processorFrequency = 200_000_000;
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 10 * 125 - 10 * 200);
  });

  it('CLKSOURCE를 바꾸면 그때의 CVR에서 새 클록으로 이어서 센다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE | CLKSOURCE);
    clock.advance(10);
    systick.writeCsr(ENABLE);
    clock.advance(10);
    expect(systick.readCvr()).toBe(0xffffff - 10 * 125 - 10);
  });

  it('프로세서 클록이 0 Hz이면 CLKSOURCE=1 카운터가 멈추고 알람이 없다', () => {
    const { clock, systick } = createSysTick();
    systick.writeCsr(ENABLE | CLKSOURCE);
    clock.advance(1);
    systick.processorFrequency = 0;
    expect(clock.hasAlarm).toBe(false);
    clock.advance(1000);
    expect(systick.readCvr()).toBe(0xffffff - 125);

    systick.processorFrequency = PROCESSOR_HZ;
    clock.advance(1);
    expect(systick.readCvr()).toBe(0xffffff - 125 - 125);
  });

  it('프로세서 클록 주기가 정수 나노초가 아니어도 RVR + 1 tick마다 정확히 만료한다', () => {
    const { clock, systick, state } = createSysTick(REFERENCE_HZ, 48_000_000);
    // 3 tick은 62.5 ns다. 이진수로 정확히 표현되는 값이라 시계 오차 없이 주기마다 만료를 센다
    start(systick, 2, ENABLE | TICKINT | CLKSOURCE);
    for (let i = 1; i <= 1000; i++) {
      clock.tick(62.5);
      expect(state.exceptions).toBe(i);
    }
    // 1.5 tick이 지나면 센 tick은 1이라 재장전한 RVR 값이다
    clock.tick(31.25);
    expect(systick.readCvr()).toBe(2);
  });
});
