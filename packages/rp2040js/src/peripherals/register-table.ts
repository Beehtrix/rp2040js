/** 레지스터 접근 종류. 데이터시트 표의 Type 열에서 쓰기·읽기 동작이 갈리는 셋만 둔다. */
export type RegisterAccess = 'rw' | 'ro' | 'wo';

export interface RegisterSpec {
  /** 블록 안 오프셋. `BasePeripheral`이 넘기는 값(0x000~0xfff)이다. */
  offset: number;
  /** 기본은 'rw'. */
  access?: RegisterAccess;
  /** 리셋값. 쓰기 마스크 밖의 읽기 전용 필드 값도 여기에 둔다. 기본 0. */
  reset?: number;
  /** 'rw'에서 저장할 비트. 마스크 밖 비트는 쓰기가 바꾸지 않는다. 기본은 32비트 전체. */
  writeMask?: number;
  /**
   * 값을 표 밖(코어·다른 모듈·계산)이 통째로 가질 때의 읽기. 있으면 표의 저장값 대신 이 값을 돌려주고
   * 표는 값을 저장하지 않는다. 'rw'는 `set`과 함께 써야 한다.
   */
  get?: () => number;
  /**
   * 'rw'에서 마스크한 값을 받는 쓰기. `get`이 없으면 표가 값을 저장한 뒤에 부르는 쓰기 훅이고,
   * `get`이 있으면 값을 받는 저장소다.
   */
  set?: (value: number) => void;
  /** 표 밖 상태가 정하는 읽기 전용 비트(예: 코어 정지 표시). 읽을 때 저장값에 OR한다. */
  liveBits?: () => number;
}

/**
 * 주변장치 레지스터의 오프셋·리셋값·쓰기 마스크·접근 종류를 선언하는 표.
 *
 * 선언한 오프셋만 처리한다. `read`가 undefined이거나 `write`가 false이면 블록의 기존 switch가
 * 이어받는다. 별칭(SET·CLR·XOR) 해석은 버스가 하고, 표는 합쳐진 값을 일반 쓰기로 받는다.
 * 쓰기 전용 레지스터의 쓰기는 부작용이 블록에 있으므로 표가 처리하지 않는다.
 */
export class RegisterTable {
  private readonly specs = new Map<number, Required<Pick<RegisterSpec, 'access'>> & RegisterSpec>();
  private readonly values = new Map<number, number>();

  constructor(specs: readonly RegisterSpec[]) {
    for (const spec of specs) {
      if (this.specs.has(spec.offset)) {
        throw new Error(`Register 0x${spec.offset.toString(16)} is declared twice`);
      }
      this.specs.set(spec.offset, { access: 'rw', ...spec });
    }
    this.reset();
  }

  /** 표가 저장한 값을 리셋값으로 되돌린다. `get`·`set`으로 밖에 둔 값은 건드리지 않는다. */
  reset() {
    for (const [offset, spec] of this.specs) {
      this.values.set(offset, (spec.reset ?? 0) >>> 0);
    }
  }

  /** 선언한 레지스터의 값. 선언하지 않았으면 undefined라서 블록이 이어받는다. */
  read(offset: number) {
    const spec = this.specs.get(offset);
    if (!spec) {
      return undefined;
    }
    if (spec.access === 'wo') {
      return 0;
    }
    const stored = spec.get ? spec.get() : this.values.get(offset)!;
    return (stored | (spec.liveBits?.() ?? 0)) >>> 0;
  }

  /** 처리했으면 true. 선언하지 않았거나 쓰기 전용이면 false라서 블록이 이어받는다. */
  write(offset: number, value: number) {
    const spec = this.specs.get(offset);
    if (!spec || spec.access === 'wo') {
      return false;
    }
    if (spec.access === 'rw') {
      const masked = (value & (spec.writeMask ?? 0xffffffff)) >>> 0;
      if (!spec.get) {
        // 읽기 전용 필드가 섞인 레지스터는 마스크 밖 비트를 그대로 둔다.
        const keep = this.values.get(offset)! & ~(spec.writeMask ?? 0xffffffff);
        this.values.set(offset, (keep | masked) >>> 0);
      }
      spec.set?.(masked);
    }
    return true;
  }
}
