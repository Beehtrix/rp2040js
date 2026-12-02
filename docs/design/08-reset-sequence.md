# 리셋 순서표

칩 전체 리셋과 RESETS 블록 리셋이 함께 쓰는 순서표다. 구현은 `packages/rp2040js/src/reset-sequence.ts`의 `ResetSequence`이고, `RP2040.resetSequence`가 소유한다. 표의 내용은 `rp2040.ts`에 있다.

## 구성

| 역할                | 담당                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------- |
| 순서표와 행         | `RP2040.resetSequence`. 행마다 리셋할 블록의 비트(`block`)와 `reset(mask)`를 둔다.        |
| 순서·선택·오류 처리 | `ResetSequence`. 표를 돌리는 규칙만 갖고 주변장치를 모른다.                               |
| 칩 리셋 호출        | `RP2040.reset()`이 `resetChip()`을 부른다.                                                |
| 블록 리셋 호출      | RESETS `RESET` 쓰기(`RPReset`)가 0에서 1로 바뀐 비트를 모아 `resetBlocks(mask)`로 넘긴다. |
| 비트 이름           | `ResetBlock`. 표 203의 비트 0~24에 블록 이름(`ADC`=0 … `USBCTRL`=24)을 붙인다.            |

## 표 규칙

- 행의 순서가 리셋 순서다. 시계 알람을 쓰는 블록(TIMER, watchdog, RTC, DMA, PIO 등)을 앞에 둔다.
- `block`이 있는 행은 칩 리셋과 그 비트가 켜진 블록 리셋에서 돈다.
- `block`이 없는 행은 칩 리셋에서만 돈다(박자 생성기, watchdog, DREQ, SIO, XOSC, ROSC, CLOCKS, RESETS, PSM, XIP, SSI, 코어).
- 표 203의 25개 비트가 정확히 한 번씩 나와야 한다. 빠지거나 겹치면 `ResetSequence`를 만들 때 던진다.
- JTAG, SYSINFO, TBMAN은 모델에 바뀌는 상태가 없어 아무것도 하지 않는 행이다.
- 칩 리셋은 모든 비트를 켠 마스크(`ALL_RESET_BLOCKS`, 0x1ffffff)를 행에 넘긴다.

## 행이 마스크를 보는 경우

`reset(mask)`는 이번에 리셋하는 블록 전체를 받는다. 다른 블록과 짝을 이루는 행만 이 마스크를 쓴다.

| 행         | 마스크 조건          | 동작                                                                   |
| ---------- | -------------------- | ---------------------------------------------------------------------- |
| PADS_BANK0 | IO_BANK0 비트 꺼짐   | `reset()` 뒤에 GPIO pad 레지스터를 리셋값으로 돌린다(`resetGpioPads`). |
| PADS_BANK0 | IO_BANK0 비트 켜짐   | `reset()`만 한다. IO_BANK0 행의 `RPIO.reset()`이 pad를 함께 맞춘다.    |
| IO_BANK0   | PADS_BANK0 비트 켜짐 | `ioBank0.reset(true)`로 pad까지 돌린다.                                |
| IO_BANK0   | PADS_BANK0 비트 꺼짐 | `ioBank0.reset(false)`로 pad는 그대로 둔다.                            |

IO_BANK0만 리셋하면 pad는 그대로이고, PADS_BANK0만 리셋하면 pad 레지스터에 리셋값을 쓴 것처럼 돌아간다. 칩 리셋은 둘을 함께 리셋하는 경우와 같다.

## 후처리

모든 행 뒤에 같은 마스크로 돈다.

- CS 재계산: IO_QSPI 또는 PADS_QSPI 비트가 켜졌으면 `ssi.updateChipSelect()`로 리셋한 값에서 CS 레벨을 다시 계산해 flash에 알린다.
- 클록 복구 판정: PLL_SYS 또는 PLL_USB 비트가 켜졌으면 `clocks.pllReset()`으로 클록 복구가 멈춤을 다시 판정한다. 리셋한 PLL이 clk_sys의 소스이면 윈도우를 연다. 칩 리셋에서는 `clocks.reset()`이 RESUS를 끈 뒤라 아무 일도 하지 않는다. 규칙은 [클록 복구](17-clock-resus.md)에 있다.
- GPIO 핀 갱신: 리셋한 블록과 관계없이 모든 핀을 한 번 다시 평가한다. `gpioOutputSources.outputChanged`에 GPIO 0~29 전체 마스크를 넘긴다. 근거는 `12-gpio-pin.md`의 출력 변경 알림 절이다.

## 오류 처리

- 한 행이나 후처리가 던져도 나머지를 끝까지 돌리고 첫 예외를 마지막에 다시 던진다.
- 칩 리셋과 블록 리셋이 같은 구현을 쓰므로 규칙이 같다. 클록·GPIO 리스너가 던질 수 있다.

## 블록 리셋의 범위

- PLL을 리셋해도 클록은 다시 계산하지 않는다. 리셋한 PLL은 PWR이 꺼짐(0x2d)이라 0 Hz이고 `RPClocks`가 마지막 값을 유지한다. 펌웨어가 PLL 레지스터를 다시 쓰면 그때 계산한다. 소스는 리셋 중에 `onChange`를 부르지 않는다. 클록 복구 판정만 후처리에서 한다. 규칙은 [클록 소스](15-clock-sources.md)에 있다.
- DMA를 리셋해도 DREQ 레벨은 그대로다. 칩 리셋만 `dreq.reset()`을 부른다. 근거는 `07-dreq.md`다.
- `RESETS.RESET`과 `RESET_DONE`은 `resetBlocks()`가 바꾸지 않는다. 레지스터 값은 `RPReset`이 관리한다.

## bootrom을 건너뛰는 부팅

`RP2040.bootFromFlash()`는 TIMER, IO_QSPI, PADS_QSPI의 리셋을 푼다. 이 값은 `ResetBlock` 이름으로 만든 `BOOTROM_UNRESET_BLOCKS`다. 1에서 0으로 쓰므로 블록을 리셋하지 않는다.

## 가정

- 리셋 종류(POR, RUN 핀, watchdog)별 범위 차이는 모델링하지 않는다. 칩 리셋은 모두 같은 표를 돈다.
- 블록 리셋은 즉시 끝난다. `RESET_DONE`은 리셋에서 빠진 블록을 바로 1로 읽는다.
