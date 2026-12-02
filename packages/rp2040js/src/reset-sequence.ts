/**
 * RESETS `RESET` 레지스터의 비트(표 203). 비트 이름이 곧 리셋되는 블록이다.
 * JTAG·SYSINFO·TBMAN은 모델에 바뀌는 상태가 없어 표에서 아무것도 하지 않는 행으로 둔다.
 */
export const ResetBlock = {
  ADC: 0,
  BUSCTRL: 1,
  DMA: 2,
  I2C0: 3,
  I2C1: 4,
  IO_BANK0: 5,
  IO_QSPI: 6,
  JTAG: 7,
  PADS_BANK0: 8,
  PADS_QSPI: 9,
  PIO0: 10,
  PIO1: 11,
  PLL_SYS: 12,
  PLL_USB: 13,
  PWM: 14,
  RTC: 15,
  SPI0: 16,
  SPI1: 17,
  SYSCFG: 18,
  SYSINFO: 19,
  TBMAN: 20,
  TIMER: 21,
  UART0: 22,
  UART1: 23,
  USBCTRL: 24,
} as const;

export type ResetBlockName = keyof typeof ResetBlock;

/** `RESET`·`RESET_DONE`의 유효 비트. 칩 리셋은 이 마스크로 모든 행을 돌린다. */
export const ALL_RESET_BLOCKS = 0x1ffffff;

export interface ResetStep {
  /** 이 행을 리셋하는 RESETS 비트. 없으면 칩 리셋에서만 돈다(watchdog, SIO, 클록, 코어 등). */
  block?: number;
  /** `mask`는 이번에 리셋하는 블록들이다. 다른 블록과 짝을 이루는 행(pad와 IO)이 본다. */
  reset(mask: number): void;
}

const BLOCK_NAMES = Object.entries(ResetBlock) as Array<[ResetBlockName, number]>;

/**
 * 칩 전체 리셋과 RESETS 블록 리셋이 함께 쓰는 순서표다. `RP2040`이 소유한다.
 *
 * - 행의 순서가 리셋 순서다. 시계 알람을 쓰는 블록부터 멈추도록 표를 짠다.
 * - `resetChip()`은 모든 행을, `resetBlocks(mask)`는 `block`이 `mask`에 켜진 행만 돈다.
 * - 후처리는 모든 행 뒤에 같은 마스크로 돈다. 리셋한 블록의 결과를 다른 곳에 알린다.
 * - 한 행이 던져도 나머지 행과 후처리를 끝까지 돌리고 첫 예외를 마지막에 다시 던진다.
 * - 표 203의 25개 비트가 정확히 한 번씩 나와야 한다. 아니면 만들 때 던진다.
 */
export class ResetSequence {
  constructor(
    private readonly steps: readonly ResetStep[],
    private readonly after: ReadonlyArray<(mask: number) => void>,
  ) {
    for (const [name, bit] of BLOCK_NAMES) {
      const count = steps.filter((step) => step.block === bit).length;
      if (count !== 1) {
        throw new Error(
          `리셋 표에 ${name}(비트 ${bit})가 ${count}번 나온다. 정확히 한 번이어야 한다.`,
        );
      }
    }
  }

  resetChip() {
    this.run(ALL_RESET_BLOCKS, () => true);
  }

  /** `mask`는 표 203 비트로 쓴 블록 집합이다. 마스크의 다른 비트는 무시한다. */
  resetBlocks(mask: number) {
    this.run(mask, (step) => step.block !== undefined && (mask & (1 << step.block)) !== 0);
  }

  private run(mask: number, selected: (step: ResetStep) => boolean) {
    let failed = false;
    let error: unknown;
    const attempt = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        if (!failed) {
          failed = true;
          error = e;
        }
      }
    };
    for (const step of this.steps) {
      if (selected(step)) {
        attempt(() => step.reset(mask));
      }
    }
    for (const after of this.after) {
      attempt(() => after(mask));
    }
    if (failed) {
      throw error;
    }
  }
}
