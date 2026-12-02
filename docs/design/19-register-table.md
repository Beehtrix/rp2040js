# 레지스터 선언 표

데이터시트 표와 다르게 동작하던 주변장치 레지스터를 선언으로 맞추는 도우미다. 구현은 `packages/rp2040js/src/peripherals/register-table.ts`의 `RegisterTable`이다. 모든 블록에 쓰지 않는다. 데이터시트와 어긋난 블록만 쓴다.

## 선언 항목

| 항목        | 뜻                                                                                                          | 기본        |
| ----------- | ----------------------------------------------------------------------------------------------------------- | ----------- |
| `offset`    | 블록 안 오프셋. `BasePeripheral`이 넘기는 값(0x000~0xfff)이다.                                              | 필수        |
| `access`    | `rw`, `ro`, `wo`                                                                                            | `rw`        |
| `reset`     | 리셋값. 쓰기 마스크 밖의 읽기 전용 필드 값도 여기에 둔다.                                                   | 0           |
| `writeMask` | `rw`에서 저장할 비트. 마스크 밖 비트는 쓰기가 바꾸지 않고 읽으면 `reset`의 값이다.                          | 32비트 전체 |
| `get`·`set` | 값을 표 밖(코어·다른 모듈·계산)이 가질 때의 읽기·쓰기. `set`만 있으면 표가 저장하고 `set`은 쓰기 훅이 된다. | 없음        |
| `liveBits`  | 표 밖 상태가 정하는 읽기 전용 비트. 읽을 때 저장값에 OR한다.                                                | 없음        |

## 처리 계약

- 블록은 `readUint32`에서 `registers.read(offset)`을, `writeUint32`에서 `registers.write(offset, value)`를 먼저 부른다. 선언하지 않은 오프셋은 `read`가 `undefined`, `write`가 `false`라서 블록의 기존 `switch`가 이어받는다.
- `rw` 쓰기는 `value & writeMask`만 저장한다. 읽기는 항상 부호 없는 수다.
- `ro` 쓰기는 `true`를 돌려주고 값을 바꾸지 않는다. 경고도 남기지 않는다.
- `wo` 읽기는 0이다. `wo` 쓰기는 `false`라서 부작용을 가진 블록의 코드가 맡는다.
- `get`이 있는 `rw`는 `set`이 있어야 한다. 이때 표는 값을 저장하지 않는다.
- 같은 오프셋을 두 번 선언하면 생성자가 예외를 던진다.
- `reset()`은 표가 저장한 값만 리셋값으로 되돌린다. `get`·`set` 밖의 저장소는 블록이 리셋한다. 블록의 `reset()`이 표의 `reset()`을 불러야 한다.
- SET·CLR·XOR 별칭 해석은 `bus.ts`가 한다. 표는 합쳐진 값을 일반 쓰기로 받는다. `InterruptRegisters`와 합치지 않는다.
- 워드가 아닌 접근 폭 변환도 버스가 한다.

## 선언을 쓰는 블록

| 블록       | 선언한 레지스터                                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------------------------------- |
| PPB        | VTOR·SHPR2·SHPR3 마스크, CCR, SHCSR, MPU_TYPE·CTRL·RNR. AIRCR·MPU_RBAR·MPU_RASR는 쓰기 동작 때문에 `switch`가 맡는다. |
| SYSCFG     | PROC_CONFIG(`liveBits`로 PROCn_HALTED), PROC_IN_SYNC_BYPASS·_HI, DBGFORCE, MEMPOWERDOWN                               |
| BUSCTRL    | BUS_PRIORITY(`set`으로 ACK를 켠다), BUS_PRIORITY_ACK                                                                  |
| XIP_CTRL   | STREAM_ADDR·STREAM_CTR 마스크, STREAM_FIFO                                                                            |
| ROSC       | PHASE 리셋값과 마스크                                                                                                 |
| USB        | USBPHY_DIRECT·OVERRIDE·TRIM, USB_MUXING(`set`이 쓰기 훅)                                                              |
| SSI        | MWCR·TXFTLR·RXFTLR·IMR·DMACR·DMATDLR·DMARDLR, ISR·RISR·*ICR(읽기 전용)                                                |
| PADS_BANK0 | SWCLK·SWD                                                                                                             |
| UART       | UARTILPR                                                                                                              |
| I2C        | IC_ACK_GENERAL_CALL, IC_CLR_RESTART_DET(읽으면 RESTART_DET를 지운다)                                                  |

PLL·IO_BANK0·PADS·PWM·UART CR·I2C IC_ENABLE·XOSC·ADC·CLOCKS·TIMER·RTC·PIO, USB의 INT_EP_CTRL·EP_STALL_ARM·NAK_POLL·USB_PWR, SSI의 CTRLR0·CTRLR1·BAUDR·SER·SPI_CTRLR0는 선언 없이 각 블록의 쓰기 코드에서 마스크한다. 쓰기 동작이 이미 `switch`에 있는 레지스터는 그 자리에서 마스크한다.

## 쓰기 마스크 규칙

- 데이터시트가 예약(Reserved)으로 둔 비트는 저장하지 않고 0으로 읽는다. 이 저장소의 규칙이다. 데이터시트는 예약 비트 읽기를 "undefined"로 두는 표가 많다.
- 자기 클리어(SC) 비트는 저장하지 않는다. PWM CSR의 PH_ADV·PH_RET이 그렇다.
- 확인은 `register-conformance.spec.ts`가 한다. 표의 값은 데이터시트의 리터럴이다. 코드의 상수를 가져오지 않는다.
  - 리셋 직후 리셋값을 읽고 경고가 없다.
  - 32비트를 모두 1로 쓰면 마스크한 값만 읽힌다.
  - 0을 쓰면 쓸 수 있는 비트가 모두 지워진다.
  - 칩 리셋이 리셋값으로 되돌린다.
  - 읽기 전용은 쓰기가 값과 경고를 바꾸지 않는다.

## PPB(Cortex-M0+ 시스템 제어)

필드, 접근 종류, VECTKEY 조건, VECTCLRACTIVE 조건은 데이터시트 표 107~118에 있다. 데이터시트가 침묵하는 것은 AIRCR 읽기의 상위 16비트("Reads as Unknown")다. 이 값은 ARMv6-M Architecture Reference Manual B3.2.6을 따른다. 코드 주석에도 같은 구분을 쓴다.

- AIRCR 쓰기는 상위 16비트(VECTKEY)가 0x05FA일 때만 반영한다. 읽으면 상위 16비트가 0xFA05(VECTKEYSTAT)이고 ENDIANESS는 0이다.
- SYSRESETREQ는 쓴 코어만 `core.reset()`으로 리셋한다. 칩의 주변장치와 다른 코어는 리셋하지 않는다(데이터시트 §2.4.2.9). CMSIS `NVIC_SystemReset`이 쓰는 값(VECTKEY | SYSRESETREQ)이 이 경로로 들어온다. `ppb-registers.spec.ts`가 그 쓰기를 검사한다.
- VECTCLRACTIVE는 `debug.isHalted(core)`일 때만 활성 예외를 지운다(`CortexM0Core.clearActiveExceptions()`). 표 108은 이 비트를 코어가 멈춘 동안 DAP만 켤 수 있다고 한다.
- CCR은 0x208을 읽는다(STKALIGN·UNALIGN_TRP가 1). 표 110의 Reset 열 0x0과 본문의 "항상 1"이 어긋나 본문을 따른다.
- SHCSR는 SVCALLPENDED(bit 15)만 둔다. `Nvic`의 SVCall pending과 같은 상태다. 새로 pending이 되면 `onChange`가 WFI 대기를 깨우고 SEVONPEND 이벤트를 낸다.
- MPU는 레지스터 값만 저장한다. 영역은 8개이고 `RNR & 7`이 RBAR·RASR 뱅크를 고른다(가정: RNR 8~15는 같은 뱅크). RBAR에 VALID=1을 쓰면 RNR을 REGION으로 바꾼다.

## 가정과 한계

- BUSCTRL BUS_PRIORITY_ACK는 리셋값 0이다. BUS_PRIORITY를 쓰면 바로 1이 된다(가정: 중재 지연이 없다). 이전에는 항상 1이었다.
- ROSC COUNT는 ROSC 주파수로 0까지 센다. ROSC가 켜져 있고 안정적이며 dormant가 아닌 동안만 센다.
- SYSCFG PROCn_HALTED는 디버거 정지를 따른다. DBGFORCE의 SWDO는 0으로 읽는다.
- USB USBPHY_DIRECT의 RX_* 읽기 전용 비트는 0으로 읽는다. 선로 상태를 모델링하지 않는다.
- XIP CTRL은 표 밖 `switch`가 맡는다. `EN`·`POWER_DOWN`은 XIP 캐시 SRAM(`0x15000000`) 접근 가능 여부를 정한다([버스](02-bus.md)).
- XIP STREAM_FIFO는 0을 읽는다. 스트리밍 전송을 모델링하지 않아 STREAM_CTR는 줄지 않는다.
- SSI ISR·RISR·*ICR는 0을 읽는다. SSI 인터럽트를 모델링하지 않는다. IMR은 저장만 한다.
- 효과 없이 저장만 하는 레지스터: MPU 영역(주소 검사 없음), SYSCFG MEMPOWERDOWN·DBGFORCE·PROC_IN_SYNC_BYPASS, ROSC PHASE, UART UARTILPR, I2C IC_ACK_GENERAL_CALL.
- I2C IC_CLR_RESTART_DET는 raw 비트를 지운다. 모델이 slave를 다루지 않아 RESTART_DET를 스스로 세우지 않는다.
- 범위 밖: SYSINFO CHIP_ID, CLK_ENABLED0·1 리셋값.
