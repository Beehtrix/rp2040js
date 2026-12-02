import { FLASH_START_ADDRESS } from './bus.js';
import type { CortexM0Core } from './cortex-m0-core.js';
import type { RP2040 } from './rp2040.js';

/** BKPT를 실행한 코어를 알리는 함수. `DebugControl.attach()`에 넘긴다. */
export type BreakpointListener = (core: CortexM0Core) => void;

/**
 * 디버거(GDB 서버)가 칩을 다루는 접점이다. 코어는 `CortexM0Core` 객체로 가리키고 번호는 `core.index`다.
 * 진짜 어댑터는 `DebugControl`이고, 서버 시험은 호출을 기록하는 가짜를 쓴다.
 */
export interface DebugPort {
  /** 두 코어. `cores[0]`이 core0이다. */
  readonly cores: readonly CortexM0Core[];
  /** `core`가 디버거 정지 상태인지 본다. */
  isHalted(core: CortexM0Core): boolean;
  /** `core`를 디버거 정지 상태로 두거나 푼다. */
  setHalted(core: CortexM0Core, halted: boolean): void;
  /**
   * `core`를 명령 하나 진행한다. `alone`이면 다른 코어는 실행하지 않는다.
   * 그동안 다른 코어가 BKPT를 실행했으면 그 코어를 돌려준다. 이 동안은 BKPT 알림을 보내지 않는다.
   */
  step(core: CortexM0Core, alone: boolean): CortexM0Core | undefined;
  /** BKPT 알림을 붙인다. 돌려주는 함수가 뗀다. 붙어 있는 동안 BKPT는 실행한 코어의 PC를 되돌린 뒤 `listener`로 간다. */
  attach(listener: BreakpointListener): () => void;
  /** `core`의 관점으로 메모리를 읽는다. SIO·PPB는 코어마다 다르기 때문이다. */
  readMemory(core: CortexM0Core, address: number, length: number): Uint8Array;
  /**
   * `core`의 관점으로 메모리를 쓴다. 정렬된 4바이트는 32비트 쓰기 하나로 보낸다.
   * 0x10 창의 flash 범위는 flash 배열에 직접 쓴다(디버거 전용, 하드웨어와 다르다).
   */
  writeMemory(core: CortexM0Core, address: number, data: Uint8Array): void;
}

/** 칩 쪽 디버그 제어. 계약은 `docs/design/10-debug.md`. */
export class DebugControl implements DebugPort {
  /** 붙은 알림. 없으면 BKPT는 원래 `rp2040.onBreak`로 간다. */
  private listener: BreakpointListener | undefined;
  /** 붙기 전의 `rp2040.onBreak`. 뗄 때 되돌린다. */
  private previousOnBreak: ((code: number) => void) | undefined;
  /** 붙이기마다 새로 만든다. 이미 뗀 해제 함수가 새 붙이기를 떼지 못하게 한다. */
  private attachToken: object | undefined;
  /** 단계 실행 중인 코어. 없으면 단계 실행 중이 아니다. */
  private steppingCore: CortexM0Core | undefined;
  /** 단계 실행 중 `steppingCore`가 아닌 코어가 실행한 BKPT */
  private otherBreakCore: CortexM0Core | undefined;

  constructor(private readonly rp2040: RP2040) {}

  get cores() {
    return this.rp2040.cores;
  }

  isHalted(core: CortexM0Core) {
    return this.rp2040.scheduler.debugHalted[core.index];
  }

  setHalted(core: CortexM0Core, halted: boolean) {
    this.rp2040.scheduler.setDebugHalted(core, halted);
  }

  step(core: CortexM0Core, alone: boolean) {
    this.steppingCore = core;
    this.otherBreakCore = undefined;
    try {
      if (alone) {
        this.rp2040.stepAlone(core);
      } else {
        this.rp2040.step(core);
      }
    } finally {
      this.steppingCore = undefined;
    }
    return this.otherBreakCore;
  }

  attach(listener: BreakpointListener) {
    if (this.attachToken) {
      throw new Error('이미 BKPT 알림이 붙어 있다');
    }
    const token = {};
    this.attachToken = token;
    this.listener = listener;
    this.previousOnBreak = this.rp2040.onBreak;
    this.rp2040.onBreak = () => this.handleBreak();
    return () => {
      if (this.attachToken !== token) {
        return;
      }
      this.attachToken = undefined;
      this.listener = undefined;
      this.rp2040.onBreak = this.previousOnBreak!;
      this.previousOnBreak = undefined;
    };
  }

  /** BKPT를 실행한 코어는 `rp2040.currentCore`다. */
  private handleBreak() {
    const core = this.rp2040.currentCore;
    core.PC -= core.breakRewind;
    if (this.steppingCore) {
      // 단계 실행한 코어의 BKPT는 단계 응답이 알린다. 다른 코어의 BKPT만 호출한 쪽에 돌려준다.
      if (core !== this.steppingCore) {
        this.otherBreakCore = core;
      }
      return;
    }
    this.listener?.(core);
  }

  readMemory(core: CortexM0Core, address: number, length: number) {
    const result = new Uint8Array(length);
    this.withCurrentCore(core, () => {
      for (let i = 0; i < length; i++) {
        result[i] = this.rp2040.readUint8(address + i);
      }
    });
    return result;
  }

  /**
   * 메모리에 쓴다. 0x10 XIP 창의 flash 범위는 버스를 거치지 않고 `rp2040.flash`에 직접 쓴다.
   * 버스의 0x10 창 쓰기는 flash를 바꾸지 않으므로(`docs/design/02-bus.md`) 디버거가 중단점이나 코드를 넣으려면 이 길이 필요하다.
   * 실제 디버거는 flash 쓰기 알고리즘을 쓰므로 이 직접 쓰기는 하드웨어와 다른 디버거 전용 편의다.
   * 0x11~0x13 미러는 직접 쓰지 않고 버스 규칙을 따른다.
   */
  writeMemory(core: CortexM0Core, address: number, data: Uint8Array) {
    const { flash } = this.rp2040;
    // SIO·PPB는 워드 접근만 받고(§2.4.3.4), 주변장치는 바이트 쓰기를 32비트로 복제해 받는다(§2.1.4).
    // 그래서 정렬된 4바이트는 32비트 쓰기 하나로 보낸다.
    this.withCurrentCore(core, () => {
      let i = 0;
      while (i < data.length) {
        const target = (address + i) >>> 0;
        const flashOffset = target - FLASH_START_ADDRESS;
        if (flashOffset >= 0 && flashOffset < flash.length) {
          const run = Math.min(data.length - i, flash.length - flashOffset);
          flash.set(data.subarray(i, i + run), flashOffset);
          i += run;
          continue;
        }
        if ((target & 3) === 0 && i + 4 <= data.length) {
          const value =
            (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24)) >>> 0;
          this.rp2040.writeUint32(target, value);
          i += 4;
        } else {
          this.rp2040.writeUint8(target, data[i]);
          i++;
        }
      }
    });
  }

  /** 접근하는 동안만 `rp2040.currentCore`를 `core`로 바꾼다. */
  private withCurrentCore(core: CortexM0Core, access: () => void) {
    const { rp2040 } = this;
    const previous = rp2040.currentCore;
    rp2040.currentCore = core;
    try {
      access();
    } finally {
      rp2040.currentCore = previous;
    }
  }
}
