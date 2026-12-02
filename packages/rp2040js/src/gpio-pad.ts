/**
 * pad 레벨을 정하는 순서. 규칙은 docs/design/12-gpio-pin.md에 있다.
 * 칩 모델을 import하지 않는다. 직전 레벨은 부르는 쪽이 가진다.
 */

/** `resolvePadLevel`의 입력 */
export interface PadLevelInputs {
  /** 외부 회로가 구동하는 값. 구동하지 않으면 `null` */
  external: boolean | null;

  /** OEToPad. 주변장치의 출력 enable에 OEOVER를 적용한 값 */
  outputEnable: boolean;

  /** pad OD */
  outputDisable: boolean;

  /** OutToPad. 주변장치의 출력 값에 OUTOVER를 적용한 값 */
  outputValue: boolean;

  /** PUE */
  pullUp: boolean;

  /** PDE */
  pullDown: boolean;

  /** 직전 pad 레벨 */
  previous: boolean;
}

/**
 * 출력 드라이버가 pad를 구동하는지 돌려준다.
 * pad OD는 주변장치의 OE보다 우선하므로(데이터시트 표 346) OD가 켜지면 OEToPad가 참이어도 구동하지 않는다.
 */
export function padDriven(outputEnable: boolean, outputDisable: boolean) {
  return outputEnable && !outputDisable;
}

/**
 * pad 레벨을 정한다. 우선순위는 외부 구동 → 출력 드라이버 → pull → 직전 레벨이다.
 * 출력 드라이버가 켜진 동안에는 pull이 적용되지 않는다(§2.19.4).
 * PUE와 PDE가 함께 켜지면 bus keeper라 직전 레벨을 유지한다(§2.19.4.1).
 */
export function resolvePadLevel(inputs: PadLevelInputs) {
  if (inputs.external !== null) {
    return inputs.external;
  }
  if (padDriven(inputs.outputEnable, inputs.outputDisable)) {
    return inputs.outputValue;
  }
  if (inputs.pullUp !== inputs.pullDown) {
    return inputs.pullUp;
  }
  return inputs.previous;
}
