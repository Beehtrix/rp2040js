---
'@cp949/rp2040js': patch
---

주변장치 레지스터를 데이터시트 표에 맞춘다. 레지스터 선언 표(`RegisterTable`)로 리셋값·쓰기 마스크·접근 종류를 선언하고, 어긋난 블록에만 쓴다. 설계는 `docs/design/19-register-table.md`다.

- 추가(PPB): AIRCR는 VECTKEY가 0x05FA일 때만 쓴다. SYSRESETREQ는 쓴 코어만 리셋하고, VECTCLRACTIVE는 디버거가 멈춘 코어의 활성 예외를 지운다. 읽으면 상위 16비트가 0xFA05다. CCR(0x208), SHCSR(SVCALLPENDED), MPU(TYPE·CTRL·RNR·RBAR·RASR)를 추가한다. MPU는 값만 저장하고 접근을 검사하지 않는다. 필드와 조건은 데이터시트 표 107~118을 따른다. 데이터시트가 "Reads as Unknown"으로 둔 AIRCR 읽기 상위 16비트(0xFA05)만 ARMv6-M ARM을 따른다.
- 추가: SYSCFG(PROC_CONFIG·PROC_IN_SYNC_BYPASS·DBGFORCE·MEMPOWERDOWN), USB(USBPHY_DIRECT·OVERRIDE·TRIM), ROSC(PHASE·COUNT), BUSCTRL(BUS_PRIORITY·ACK), XIP_CTRL(STREAM_ADDR·CTR·FIFO), SSI(MWCR·TXFTLR·RXFTLR·DMATDLR·DMARDLR·IMR·ISR·RISR·*ICR), PADS_BANK0(SWCLK·SWD), UART(UARTILPR), I2C(IC_ACK_GENERAL_CALL·IC_CLR_RESTART_DET)가 미구현 경고와 `0xffffffff` 대신 데이터시트의 리셋값을 읽는다. 쓰기 효과가 없는 레지스터가 많다. 목록과 한계는 설계 문서에 있다.
- 동작 변경: 예약 비트를 저장하지 않는다. 읽으면 0이다. 대상은 PPB VTOR·SHPR2·SHPR3, PLL, IO_BANK0 GPIO CTRL, PADS, PWM CSR·DIV, UARTCR, I2C IC_ENABLE, XOSC CTRL, ADC DIV, CLK_USB_DIV, RTC SETUP, USB, SSI, PIO SM EXECCTRL·SHIFTCTRL이다.
  - 예: PPB VTOR에 `0xffffffff`를 쓰면 `0xffffff00`을 읽는다. PWM CSR의 PH_ADV·PH_RET 비트는 저장하지 않는다.
- 동작 변경: BUSCTRL `BUS_PRIORITY_ACK`는 리셋값 0이고 `BUS_PRIORITY`를 쓰면 1이 된다. 이전에는 항상 1이었다.
- 동작 변경: TIMER `DBGPAUSE`의 리셋값은 0x6이다. 이전에는 0x7이었다. 비트 0은 예약이다.
