/**
 * 주변장치 하나의 인터럽트 raw·enable·force·status 레지스터와 IRQ 라인 갱신.
 *
 * 규칙은 docs/design/11-interrupt-registers.md에 있다.
 * 칩 모델을 import하지 않고 라인 설정 함수만 받는다.
 */
import { atomicUpdate } from './peripheral.js';

/** IRQ 라인 레벨을 정하는 함수. 주변장치가 `(irq, level) => this.rp2040.setInterrupt(irq, level)`를 넘긴다. */
export type IrqLineSetter = (irq: number, level: boolean) => void;

/** enable·force·status 레지스터 한 벌과 이 벌이 구동하는 IRQ 라인 */
export interface InterruptGroup {
  /** IRQ 번호. 배열이면 status의 비트 i가 `irq[i]` 라인을 구동한다. */
  irq: number | readonly number[];

  /** enable 레지스터의 offset */
  enable: number;

  /** status 레지스터의 offset */
  status: number;

  /** force 레지스터의 offset. 없으면 force가 없는 그룹이다. */
  force?: number;
}

/** 쓰면 raw를 지우는 레지스터. `bits`는 그 레지스터가 지울 수 있는 비트다. */
export interface InterruptClearRegister {
  /** 레지스터 offset */
  offset: number;

  /** 지울 수 있는 비트 마스크 */
  bits: number;
}

/** `InterruptRegisters`의 생성 설정 */
export interface InterruptRegistersConfig {
  /** 인터럽트 비트의 마스크 */
  bits: number;

  /** INTR(raw) 레지스터의 offset */
  intr: number;

  /** 단일 그룹의 IRQ 번호. `groups`와 함께 쓰지 않는다. */
  irq?: number | readonly number[];

  /** 그룹 목록. 그룹이 둘 이상이거나 배치가 표준과 다를 때 쓴다. `irq`와 함께 쓰지 않는다. */
  groups?: readonly InterruptGroup[];

  /** 쓰면 raw를 지우는 레지스터. 생략하면 `[intr]`이고, 빈 배열이면 raw가 읽기 전용이다. */
  clear?: readonly (number | InterruptClearRegister)[];

  /** 레지스터가 아닌 상태에서 계산하는 raw 비트. 읽을 때마다 부른다. */
  computed?: () => number;
}

/** enable를 기준으로 force를 `enable + 4`, status를 `enable + 8`에 두는 표준 배치의 그룹을 만든다. */
export function standardGroup(irq: number | readonly number[], enable: number): InterruptGroup {
  return { irq, enable, force: enable + 4, status: enable + 8 };
}

type Role =
  | { kind: 'enable'; group: number }
  | { kind: 'force'; group: number }
  | { kind: 'status'; group: number };

/** 인터럽트 레지스터 묶음. 주변장치는 raw 비트를 켜고 끄는 호출만 한다. */
export class InterruptRegisters {
  private readonly bits: number;
  private readonly intr: number;
  private readonly groups: readonly InterruptGroup[];
  private readonly computed?: () => number;
  private readonly roles = new Map<number, Role>();
  /** offset별로 지울 수 있는 비트. INTR이 지우기를 겸하면 INTR offset이 들어 있다. */
  private readonly clears = new Map<number, number>();
  private readonly enables: number[];
  private readonly forces: number[];

  /** 래치된 raw 비트 */
  private latched = 0;

  /**
   * 설정이 잘못되면 `RangeError`를 던진다.
   *
   * - `irq`와 `groups`가 둘 다 없거나 둘 다 있다.
   * - `groups`가 비어 있다.
   * - `bits`가 0이다.
   * - `irq` 배열이 비었거나 32개를 넘는다.
   * - 두 역할이 같은 offset을 쓴다. clear offset이 INTR이나 status offset과 같은 것은 허용한다.
   * - `clear`에 같은 offset이 두 번 있다.
   */
  constructor(
    private readonly setLine: IrqLineSetter,
    config: InterruptRegistersConfig,
  ) {
    const { irq, groups } = config;
    if ((irq === undefined) === (groups === undefined)) {
      throw new RangeError('irq와 groups 중 하나만 지정해야 한다');
    }
    this.bits = config.bits >>> 0;
    if (this.bits === 0) {
      throw new RangeError('bits는 0이 아니어야 한다');
    }
    this.intr = config.intr;
    this.computed = config.computed;
    this.groups = groups ?? [standardGroup(irq ?? 0, config.intr + 4)];
    if (this.groups.length === 0) {
      throw new RangeError('groups는 비어 있으면 안 된다');
    }
    this.enables = this.groups.map(() => 0);
    this.forces = this.groups.map(() => 0);

    const claimed = new Set<number>([config.intr]);
    const claim = (offset: number) => {
      if (claimed.has(offset)) {
        throw new RangeError(`offset 0x${offset.toString(16)}에 역할이 둘 이상이다`);
      }
      claimed.add(offset);
    };
    const statusOffsets = new Set<number>();
    this.groups.forEach((group, index) => {
      const lines = typeof group.irq === 'number' ? 1 : group.irq.length;
      if (lines === 0 || lines > 32) {
        throw new RangeError('irq 배열은 1개 이상 32개 이하여야 한다');
      }
      claim(group.enable);
      this.roles.set(group.enable, { kind: 'enable', group: index });
      if (group.force !== undefined) {
        claim(group.force);
        this.roles.set(group.force, { kind: 'force', group: index });
      }
      claim(group.status);
      statusOffsets.add(group.status);
      this.roles.set(group.status, { kind: 'status', group: index });
    });
    // clear offset은 INTR이나 status offset과 같을 수 있다. 그 offset은 읽으면 값을, 쓰면 지운다.
    // 그 밖의 offset은 읽을 수 없는 지우기 전용이다.
    for (const entry of config.clear ?? [config.intr]) {
      const { offset, bits } =
        typeof entry === 'number' ? { offset: entry, bits: this.bits } : entry;
      if (this.clears.has(offset)) {
        throw new RangeError(`clear에 offset 0x${offset.toString(16)}이 두 번 있다`);
      }
      if (offset !== config.intr && !statusOffsets.has(offset)) {
        claim(offset);
      }
      this.clears.set(offset, (bits & this.bits) >>> 0);
    }
  }

  /** 래치된 비트와 계산 비트를 합친 raw 값 */
  get raw() {
    return ((this.latched | (this.computed?.() ?? 0)) & this.bits) >>> 0;
  }

  /** 그룹의 status 값. `(raw & enable) | force`이고 force가 없는 그룹은 force가 0이다. */
  status(group = 0) {
    return ((this.raw & this.enables[group]) | this.forces[group]) >>> 0;
  }

  /** raw 비트를 켠다. 켜진 비트가 바뀌었으면 `true`다. */
  set(bits: number) {
    return this.update((latched) => latched | bits);
  }

  /** raw 비트를 끈다. 켜져 있던 비트가 있으면 `true`다. */
  clear(bits: number) {
    return this.update((latched) => latched & ~bits);
  }

  /** `mask` 안의 raw 비트를 `value`로 맞춘다. 바뀐 비트가 있으면 `true`다. */
  assign(mask: number, value: number) {
    return this.update((latched) => (latched & ~mask) | (value & mask));
  }

  /** IRQ 라인을 현재 레벨로 다시 보낸다. `computed` 입력이 바뀐 뒤에 부른다. */
  refresh() {
    this.sendLines();
  }

  /** raw·enable·force를 0으로 하고 IRQ 라인을 보낸다. */
  reset() {
    this.latched = 0;
    this.enables.fill(0);
    this.forces.fill(0);
    this.sendLines();
  }

  /** 이 묶음이 맡은 offset이면 읽은 값을, 아니면 `undefined`를 돌려준다. */
  read(offset: number): number | undefined {
    if (offset === this.intr) {
      return this.raw;
    }
    const role = this.roles.get(offset);
    switch (role?.kind) {
      case 'enable':
        return this.enables[role.group];
      case 'force':
        return this.forces[role.group];
      case 'status':
        return this.status(role.group);
    }
    return undefined;
  }

  /**
   * 이 묶음이 맡은 offset의 쓰기를 처리하고 `true`를 돌려준다. 맡지 않았으면 `false`다.
   * `operand`는 별칭이 읽은 값과 섞기 전의 쓴 값이다.
   */
  write(offset: number, operand: number, atomicType: number) {
    const clearBits = this.clears.get(offset);
    if (clearBits !== undefined) {
      this.update((latched) => latched & ~(operand & clearBits));
      return true;
    }
    const role = this.roles.get(offset);
    switch (role?.kind) {
      case 'enable':
        this.enables[role.group] = this.applyAtomic(this.enables[role.group], atomicType, operand);
        this.sendLines();
        return true;
      case 'force':
        this.forces[role.group] = this.applyAtomic(this.forces[role.group], atomicType, operand);
        this.sendLines();
        return true;
    }
    return false;
  }

  private applyAtomic(current: number, atomicType: number, operand: number) {
    const value = atomicType ? atomicUpdate(current, atomicType, operand) : operand;
    return (value & this.bits) >>> 0;
  }

  private update(change: (latched: number) => number) {
    const before = this.latched;
    this.latched = (change(before) & this.bits) >>> 0;
    this.sendLines();
    return this.latched !== before;
  }

  private sendLines() {
    for (let g = 0; g < this.groups.length; g++) {
      const { irq } = this.groups[g];
      const status = this.status(g);
      if (typeof irq === 'number') {
        this.setLine(irq, status !== 0);
      } else {
        for (let i = 0; i < irq.length; i++) {
          this.setLine(irq[i], !!(status & (1 << i)));
        }
      }
    }
  }
}
