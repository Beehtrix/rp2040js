---
'@cp949/rp2040js': patch
---

`RP2040.reset()`이 칩을 전원 인가 리셋(POR) 상태로 돌린다(이슈 #42). 이전에는 코어, PWM, UART와 QSPI·XIP 경로만 리셋했다. 같은 인스턴스에서 펌웨어를 다시 실행하면 이전 실행의 DMA 채널, PIO 상태 머신, 타이머 알람, GPIO 설정, 클록 설정이 남았다.

- 수정: 클록·PLL·XOSC·ROSC, RESETS·PSM, IO_BANK0·PADS_BANK0, TIMER·WATCHDOG·RTC, DMA, PIO, USB, SPI·I2C, ADC, SIO, BUSCTRL, SYSCFG `PROC0_NMI_MASK`, PWM INTR·INTE·INTF를 생성 직후 값으로 돌린다. 리셋 종류(RUN·watchdog)별 범위 차이는 모델링하지 않는다.
- 수정: 주변장치가 예약한 시계 알람(TIMER 알람, watchdog 카운터, RTC 알람, DMA 전송, PIO 사이클, USB 엔드포인트·버스 알람, ADC 변환, UART 전송)을 취소한다. 리셋 전에 예약한 알람은 리셋 뒤 실행되지 않는다.
- 수정: CLOCKS는 주파수를 생성 직후 값(clk_sys 125 MHz 등)으로 돌리고 바뀐 클록의 리스너를 부른다. 칩 dormant도 푼다.
- 수정: IO_BANK0과 PADS_BANK0를 함께 돌린다. 리셋 도중 에지 인터럽트가 생기지 않고 GPIO 리스너는 최종 상태로 한 번 불린다.
- 수정: `core.reset()`이 LR을 0xffffffff로 둔다. ARMv6-M TakeReset에서 LR은 UNKNOWN이라 ARMv7-M 값을 따랐다(가정). `bootFromFlash()`는 LR을 0으로 둔다. bootrom은 LR 0으로 부트 2단계에 들어가고, 부트 2단계는 LR이 0일 때만 flash 벡터 테이블로 넘어간다. 이전에는 `reset()` 뒤 `bootFromFlash()`로 다시 시작하면 이전 실행의 LR로 돌아가 비정렬 접근 오류로 멈췄다.
- 수정: `USBCDC`가 장치의 USB 재활성(`onUSBEnabled`)에서 열거 상태를 지우고 처음부터 다시 열거한다. 이전에는 리셋 뒤 다시 켠 장치에 설정을 보내지 않아 시리얼 출력을 받지 못했다.
- 동작 변경: watchdog 기본 처리기(`onWatchdogTrigger`)는 `reset()` 뒤 SCRATCH와 REASON을 되살린다(§4.7.4, REASON 표). `reset()`을 직접 부르면 둘도 지운다.
- 가정: watchdog 리셋 경로에서도 CTRL·LOAD·TICK은 지운다. §4.7.1은 watchdog이 rst_n_run으로만 리셋된다고 쓰지만, 만료한 카운터로 ENABLE을 남기면 리셋 직후 다시 만료한다.
- 변경 없음: SRAM, USB DPRAM, flash 데이터, VREG_AND_CHIP_RESET, 외부 입력(GPIO 외부 구동, ADC 채널 값, 콜백)은 그대로다.
- 가정: 리셋값은 생성 직후 값이다. RESETS는 모든 블록이 리셋에서 풀린 상태(RESET_DONE 0x1ffffff)로 시작한다. 데이터시트 리셋값(모든 블록이 리셋 중)과 다르지만 이 모델은 RESETS로 블록을 멈추지 않는다.
- 한계: SPI·I2C·ADC가 외부 콜백을 기다리던 전송·변환은 버린다. 리셋 뒤 외부 코드가 완료 함수(`completeTransmit()`, `completeADCRead()` 등)를 부르면 그 값은 리셋 뒤 상태에 들어간다.
- 수정: DMA DREQ를 모두 내린 뒤 주변장치가 자기 DREQ를 다시 정한다. PWM wrap DREQ처럼 주변장치가 내리지 않던 DREQ가 리셋 뒤 남지 않는다.
- 수정: watchdog `CTRL`에 TRIGGER와 다른 필드를 함께 쓰면 필드를 먼저 반영하고 TRIGGER를 마지막에 처리한다. SET 별칭으로 TRIGGER를 쓸 때 리셋 뒤 ENABLE이 되살아나 두 번째 리셋이 일어나지 않는다.
- 수정: 리셋 도중 클록·GPIO 리스너가 예외를 던져도 나머지 블록과 코어를 끝까지 리셋하고 첫 예외를 다시 던진다.
- 수정: 리셋값을 데이터시트에 맞춘다. DMA `CHn_CTRL_TRIG`의 CHAIN_TO는 자기 채널 번호 대신 0이다(표 125). USB `NAK_POLL`은 0 대신 0x00100010이다(표 432). SIO `DIV_UDIVISOR`는 1 대신 0이고 `DIV_CSR`은 READY=1로 시작한다(표 42, 표 47).
