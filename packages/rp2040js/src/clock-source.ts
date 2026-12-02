/** 클록 소스가 바뀐 뒤 불린다. 새 상태는 소스의 `running`·`frequency`로 읽는다. */
export type ClockSourceListener = () => void;

/**
 * 클록 트리에 주파수를 내는 소스(XOSC, ROSC, PLL)의 읽기 인터페이스다.
 * 각 소스가 직접 구현하고, 중앙 모듈은 두지 않는다. 계약은 `docs/design/15-clock-sources.md`.
 * 공개 진입점(`index.ts`)에는 내보내지 않는다.
 */
export interface ClockSource {
  /** 지금 동작 중인가. 꺼졌거나 안정되지 않았거나 dormant이면 false다. */
  readonly running: boolean;

  /** 출력 주파수(Hz). 0은 이 소스가 주파수를 내지 않는다는 뜻이다. */
  readonly frequency: number;

  /** `running`이나 `frequency`가 바뀔 때 `listener`를 부른다. 해제 함수를 돌려준다. */
  onChange(listener: ClockSourceListener): () => void;
}

/** `ClockSource.onChange()`의 리스너 목록. 소스가 필드로 가진다. */
export class ClockSourceNotifier {
  private readonly listeners = new Set<ClockSourceListener>();

  add(listener: ClockSourceListener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
