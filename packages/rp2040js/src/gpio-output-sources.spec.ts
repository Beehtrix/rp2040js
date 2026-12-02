// FUNCSEL별 출력 소스 등록부를 칩 없이 확인한다. 규칙은 docs/design/12-gpio-pin.md에 있다.
import { describe, expect, it } from 'vitest';
import {
  FUNCTION_PIO0,
  FUNCTION_PIO1,
  FUNCTION_PWM,
  FUNCTION_SIO,
  GpioOutputSource,
  GpioOutputSources,
} from './gpio-output-sources.js';

/** 읽을 때마다 현재 필드 값을 돌려주는 출력 소스를 만든다 */
function makeSource(initial: { enable?: number; value?: number } = {}) {
  const state = { enable: initial.enable ?? 0, value: initial.value ?? 0 };
  const source: GpioOutputSource = {
    outputEnable: () => state.enable,
    outputValue: () => state.value,
  };
  return { state, source };
}

describe('GpioOutputSources: 등록과 조회', () => {
  it('등록한 FUNCSEL은 출력 enable과 출력 값을 소스에서 읽는다', () => {
    const sources = new GpioOutputSources(() => {});
    const { source } = makeSource({ enable: 0b0110, value: 0b0100 });
    sources.register(FUNCTION_SIO, source);

    expect(sources.outputEnable(FUNCTION_SIO)).toBe(0b0110);
    expect(sources.outputValue(FUNCTION_SIO)).toBe(0b0100);
  });

  it('값을 복사하지 않아 소스가 바꾼 비트가 다음 조회에 보인다', () => {
    const sources = new GpioOutputSources(() => {});
    const { state, source } = makeSource();
    sources.register(FUNCTION_PWM, source);

    state.enable = 1;
    state.value = 1;
    expect(sources.outputEnable(FUNCTION_PWM)).toBe(1);
    expect(sources.outputValue(FUNCTION_PWM)).toBe(1);
    state.enable = 0;
    expect(sources.outputEnable(FUNCTION_PWM)).toBe(0);
  });

  it('FUNCSEL마다 다른 소스를 둔다', () => {
    const sources = new GpioOutputSources(() => {});
    sources.register(FUNCTION_PIO0, makeSource({ enable: 1 }).source);
    sources.register(FUNCTION_PIO1, makeSource({ enable: 2 }).source);

    expect(sources.outputEnable(FUNCTION_PIO0)).toBe(1);
    expect(sources.outputEnable(FUNCTION_PIO1)).toBe(2);
  });
});

describe('GpioOutputSources: 미등록 FUNCSEL', () => {
  it('등록하지 않은 FUNCSEL은 출력 enable과 출력 값이 모두 0이다', () => {
    const sources = new GpioOutputSources(() => {});
    sources.register(FUNCTION_SIO, makeSource({ enable: 0xff, value: 0xff }).source);

    for (const funcsel of [0, 1, 2, 3, 8, 9, 10, 30, 31]) {
      expect(sources.outputEnable(funcsel)).toBe(0);
      expect(sources.outputValue(funcsel)).toBe(0);
    }
  });
});

describe('GpioOutputSources: 등록 오류', () => {
  it('같은 FUNCSEL을 두 번 등록하면 RangeError를 던진다', () => {
    const sources = new GpioOutputSources(() => {});
    sources.register(FUNCTION_SIO, makeSource().source);

    expect(() => sources.register(FUNCTION_SIO, makeSource().source)).toThrow(RangeError);
  });

  it('두 번째 등록이 실패해도 처음 등록한 소스를 유지한다', () => {
    const sources = new GpioOutputSources(() => {});
    sources.register(FUNCTION_SIO, makeSource({ enable: 7 }).source);

    expect(() => sources.register(FUNCTION_SIO, makeSource({ enable: 9 }).source)).toThrow();
    expect(sources.outputEnable(FUNCTION_SIO)).toBe(7);
  });

  it('FUNCSEL 범위(0~31)를 벗어나거나 정수가 아니면 RangeError를 던진다', () => {
    const sources = new GpioOutputSources(() => {});

    for (const funcsel of [-1, 32, 1.5, Number.NaN]) {
      expect(() => sources.register(funcsel, makeSource().source)).toThrow(RangeError);
    }
  });
});

// outputChanged가 정하는 알림 규칙(오름차순, 핀마다 한 번, 범위 밖 무시)을 고정한다.
describe('GpioOutputSources: 출력 변경 알림', () => {
  it('바뀐 비트의 핀 번호를 오름차순으로 한 번씩 알린다', () => {
    const notified: number[] = [];
    const sources = new GpioOutputSources((pin) => notified.push(pin));

    sources.outputChanged((1 << 9) | (1 << 2) | (1 << 5));

    expect(notified).toEqual([2, 5, 9]);
  });

  it('바뀐 비트가 없으면 알리지 않는다', () => {
    const notified: number[] = [];
    const sources = new GpioOutputSources((pin) => notified.push(pin));

    sources.outputChanged(0);

    expect(notified).toEqual([]);
  });

  it('GPIO 0~29 밖의 비트는 알리지 않는다', () => {
    const notified: number[] = [];
    const sources = new GpioOutputSources((pin) => notified.push(pin));

    sources.outputChanged((1 << 0) | (1 << 29) | (1 << 30) | (1 << 31));

    expect(notified).toEqual([0, 29]);
  });
});
