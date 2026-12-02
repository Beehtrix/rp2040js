// DMA 페이싱 타이머(TIMER0~3)의 TREQ 시각을 계산한다. DMA·클록 레지스터를 가져오지 않는 순수 계산이다.
// 데이터시트 §2.5.5.1, 표 145: TREQ는 ((X/Y) * clk_sys) 속도로 나오고 clk_sys 한 주기에 최대 한 번이다.
// 규칙은 docs/design/18-dma-pacing.md에 있다.

// 주기 경계에 닿은 시각을 가려내는 허용 오차(주기 단위). 알람 시각에 낀 부동소수 잡음을 흡수한다.
// 상대 오차는 시각(ns)을 주기로 나눈 크기에 곱한다.
const BOUNDARY_TOLERANCE = 1e-6;
const BOUNDARY_RELATIVE_TOLERANCE = 1e-14;

/** `floor(count * x / y)`. `count`가 커도 정확하도록 몫과 나머지로 나눠 계산한다. */
function floorMulDiv(count: number, x: number, y: number) {
  const quotient = Math.floor(count / y);
  return quotient * x + Math.floor(((count - quotient * y) * x) / y);
}

/** `ceil(count * y / x)`. */
function ceilMulDiv(count: number, y: number, x: number) {
  const quotient = Math.floor(count / x);
  return quotient * y + Math.ceil(((count - quotient * x) * y) / x);
}

export class PacingTimer {
  private x = 0;
  private y = 0;
  private startNanos = 0;
  // 마지막으로 쓴 주기 길이(ns). NaN은 아직 정하지 않았다는 뜻이다.
  private lastCycleNanos = Number.NaN;

  /**
   * TIMERn을 쓸 때 부른다. 누산기를 0으로 하고 `startNanos`부터 센다.
   * X(배당)와 Y(제수)는 16비트 정수다.
   */
  restart(x: number, y: number, startNanos: number) {
    this.x = x;
    this.y = y;
    this.startNanos = startNanos;
    this.lastCycleNanos = Number.NaN;
  }

  /**
   * `afterNanos`보다 뒤인 첫 TREQ 시각(ns)을 돌려준다. X나 Y가 0이면 `null`이다.
   *
   * 누산기 정의: 시작한 뒤 주기마다 누산기에 X를 더하고, Y 이상이면 TREQ를 한 번 내고 Y를 뺀다.
   * X가 Y 이상이면 매 주기 TREQ를 낸다. X가 Y보다 작으면 k번째 TREQ는 주기 ceil(k·Y/X)에서 나온다.
   * 시각은 `startNanos + 주기 번호 × cycleNanos` 하나의 곱이라 오차가 쌓이지 않는다.
   *
   * `afterNanos`가 주기 경계의 허용 오차 안이면 그 경계에 있는 것으로 본다. 그 경계의 TREQ는 이미 지났다.
   * `cycleNanos`가 지난 호출과 달라졌으면(clk_sys 변경) `afterNanos`부터 위상을 새로 시작한다.
   */
  nextTreq(afterNanos: number, cycleNanos: number) {
    const { x, y } = this;
    if (x === 0 || y === 0) {
      return null;
    }
    if (cycleNanos !== this.lastCycleNanos) {
      if (!Number.isNaN(this.lastCycleNanos)) {
        this.startNanos = afterNanos;
      }
      this.lastCycleNanos = cycleNanos;
    }
    const elapsed = (afterNanos - this.startNanos) / cycleNanos;
    const nearest = Math.round(elapsed);
    // 상대 허용 오차는 경과 주기 수가 아니라 시각의 크기에 비례해야 한다. TREQ 시각의 반올림 오차는
    // `startNanos`·`afterNanos` 자체의 부동소수 한 단위를 따르므로, 시작이 늦으면 경과가 짧아도 오차가 크다.
    const scale = Math.max(Math.abs(afterNanos), Math.abs(this.startNanos)) / cycleNanos;
    const onBoundary =
      Math.abs(elapsed - nearest) <= BOUNDARY_TOLERANCE + scale * BOUNDARY_RELATIVE_TOLERANCE;
    // 지난 주기 경계의 번호. 시작 전이면 0이다.
    const passed = Math.max(onBoundary ? nearest : Math.floor(elapsed), 0);
    const cycle = x >= y ? passed + 1 : ceilMulDiv(floorMulDiv(passed, x, y) + 1, y, x);
    return this.startNanos + cycle * cycleNanos;
  }
}
