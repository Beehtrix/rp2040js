/**
 * FUNCSEL이 고르는 주변장치가 GPIO 핀에 주는 출력 값의 등록부. 규칙은 docs/design/12-gpio-pin.md에 있다.
 * 칩 모델을 import하지 않는다. 주변장치가 생성자에서 자신을 등록하고, `GPIOPin`은 여기서 읽는다.
 */

/** FUNCSEL 4, PWM(데이터시트 표 280) */
export const FUNCTION_PWM = 4;

/** FUNCSEL 5, SIO(데이터시트 표 280) */
export const FUNCTION_SIO = 5;

/** FUNCSEL 6, PIO0(데이터시트 표 280). PIO1은 7이다. */
export const FUNCTION_PIO0 = 6;

/** FUNCSEL 7, PIO1(데이터시트 표 280) */
export const FUNCTION_PIO1 = 7;

/** FUNCSEL 필드는 5비트다. */
const FUNCSEL_COUNT = 32;

/** IO_BANK0의 GPIO 수. 출력 변경 마스크에서 이 범위 밖의 비트는 무시한다. */
const GPIO_COUNT = 30;

/** GPIO 0~29 전부를 켠 `outputChanged` 마스크 */
export const ALL_GPIO_PINS = (1 << GPIO_COUNT) - 1;

/**
 * 주변장치가 GPIO 핀에 주는 두 값. 비트 n이 GPIOn이다.
 * 값을 복사해 두지 않도록 호출할 때마다 읽는 함수로 받는다.
 */
export interface GpioOutputSource {
  /** 출력 enable 비트마스크(OEFROMPERI) */
  outputEnable(): number;

  /** 출력 값 비트마스크(OUTFROMPERI) */
  outputValue(): number;
}

/**
 * FUNCSEL별 출력 소스를 보관하고, 출력이 바뀐 핀을 알린다. 칩 하나에 하나를 둔다.
 * 알림 규칙(오름차순, 핀마다 한 번)은 이 클래스가 정한다. 핀을 어떻게 갱신하는지는 생성자의 콜백이 안다.
 */
export class GpioOutputSources {
  private readonly sources = Array.from<GpioOutputSource | undefined>({ length: FUNCSEL_COUNT });

  /** @param notifyPin 출력이 바뀐 핀 번호를 받아 그 핀을 다시 평가한다. */
  constructor(private readonly notifyPin: (pin: number) => void) {}

  /**
   * FUNCSEL에 출력 소스를 등록한다.
   * 같은 FUNCSEL을 두 번 등록하면 `RangeError`를 던진다. 칩과 블록 리셋은 등록을 지우지 않는다.
   */
  register(funcsel: number, source: GpioOutputSource) {
    if (!Number.isInteger(funcsel) || funcsel < 0 || funcsel >= FUNCSEL_COUNT) {
      throw new RangeError(`FUNCSEL은 0~${FUNCSEL_COUNT - 1} 범위의 정수여야 한다: ${funcsel}`);
    }
    if (this.sources[funcsel]) {
      throw new RangeError(`FUNCSEL ${funcsel}에는 이미 출력 소스가 등록되어 있다`);
    }
    this.sources[funcsel] = source;
  }

  /** FUNCSEL의 출력 enable 비트마스크. 등록하지 않았으면 0이다. */
  outputEnable(funcsel: number) {
    return this.sources[funcsel]?.outputEnable() ?? 0;
  }

  /** FUNCSEL의 출력 값 비트마스크. 등록하지 않았으면 0이다. */
  outputValue(funcsel: number) {
    return this.sources[funcsel]?.outputValue() ?? 0;
  }

  /**
   * 주변장치의 출력 enable이나 출력 값이 바뀐 핀을 알린다. 비트 n이 GPIOn이다.
   * 핀 번호 오름차순으로 핀마다 한 번 알린다. GPIO 0~29 밖의 비트는 무시한다.
   */
  outputChanged(changedPins: number) {
    // 가장 낮은 켜진 비트부터 하나씩 꺼내 오름차순을 지키고, 켜진 비트 수만큼만 돈다.
    let remaining = changedPins & ALL_GPIO_PINS;
    while (remaining) {
      const lowest = remaining & -remaining;
      this.notifyPin(31 - Math.clz32(lowest));
      remaining ^= lowest;
    }
  }
}
