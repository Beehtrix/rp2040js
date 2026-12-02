// pad 레벨 해석 순서(외부 구동 → 출력 드라이버 → pull → 직전 값)를 칩 없이 확인한다.
// 근거: 데이터시트 §2.19.4(출력 드라이버가 켜진 동안 pull 미적용), §2.19.4.1(PUE·PDE 동시 설정은 bus keeper),
// 표 346(pad OD는 주변장치의 OE보다 우선). 규칙은 docs/design/12-gpio-pin.md에 있다.
// 외부 구동이 출력과 pull보다 앞서는 순서는 데이터시트 규칙이 아니라 이 모델의 확장이다.
import { describe, expect, it } from 'vitest';
import { padDriven, PadLevelInputs, resolvePadLevel } from './gpio-pad.js';

/** 구동하는 쪽도 pull도 없는 floating 상태에서 시작해 필요한 항목만 바꾼 입력을 만든다 */
function inputs(overrides: Partial<PadLevelInputs> = {}): PadLevelInputs {
  return {
    external: null,
    outputEnable: false,
    outputDisable: false,
    outputValue: false,
    pullUp: false,
    pullDown: false,
    previous: false,
    ...overrides,
  };
}

describe('padDriven: 출력 드라이버가 켜진 조건', () => {
  it('OEToPad가 켜지고 pad OD가 꺼진 경우에만 켜진다', () => {
    expect(padDriven(true, false)).toBe(true);
    expect(padDriven(false, false)).toBe(false);
    expect(padDriven(false, true)).toBe(false);
  });

  it('pad OD가 켜지면 OEToPad가 켜져 있어도 꺼진다', () => {
    expect(padDriven(true, true)).toBe(false);
  });
});

describe('resolvePadLevel: 우선순위', () => {
  it('외부 구동 값은 출력과 pull보다 우선한다', () => {
    const level = resolvePadLevel(
      inputs({ external: false, outputEnable: true, outputValue: true, pullUp: true }),
    );
    expect(level).toBe(false);
  });

  it('외부 구동이 없고 출력 드라이버가 켜지면 출력 값이 pull보다 우선한다', () => {
    expect(resolvePadLevel(inputs({ outputEnable: true, outputValue: true, pullDown: true }))).toBe(
      true,
    );
    expect(resolvePadLevel(inputs({ outputEnable: true, outputValue: false, pullUp: true }))).toBe(
      false,
    );
  });

  it('pad OD가 켜지면 출력 값을 쓰지 않고 pull을 따른다', () => {
    const level = resolvePadLevel(
      inputs({ outputEnable: true, outputDisable: true, outputValue: false, pullUp: true }),
    );
    expect(level).toBe(true);
  });

  it('PUE만 켜지면 high, PDE만 켜지면 low다', () => {
    expect(resolvePadLevel(inputs({ pullUp: true, previous: false }))).toBe(true);
    expect(resolvePadLevel(inputs({ pullDown: true, previous: true }))).toBe(false);
  });
});

describe('resolvePadLevel: 직전 값 유지', () => {
  it('PUE와 PDE가 함께 켜진 bus keeper는 직전 값을 유지한다', () => {
    expect(resolvePadLevel(inputs({ pullUp: true, pullDown: true, previous: true }))).toBe(true);
    expect(resolvePadLevel(inputs({ pullUp: true, pullDown: true, previous: false }))).toBe(false);
  });

  it('구동하는 쪽도 pull도 없는 floating 핀은 직전 값을 유지한다', () => {
    expect(resolvePadLevel(inputs({ previous: true }))).toBe(true);
    expect(resolvePadLevel(inputs({ previous: false }))).toBe(false);
  });
});
