---
'@cp949/rp2040js': patch
---

`RESETS.RESET` 비트를 켜면 그 블록을 리셋하고 `RESET_DONE`이 리셋에서 빠진 블록만 1로 보이게 한다(이슈 #59, 데이터시트 §2.14, 표 203, 표 205).

- 수정: `RESET` 비트가 0에서 1로 바뀌면 그 블록 주변장치를 리셋값으로 돌린다. 대응은 표 203을 따른다. 이미 1인 비트는 다시 리셋하지 않는다. 이전에는 값만 저장했다. 그래서 pico-sdk `i2c_deinit()`·`spi_deinit()`·`uart_deinit()` 뒤에도 FIFO, 인터럽트, `IC_ENABLE` 같은 상태가 남았다.
- 수정: `RESET_DONE`은 `RESET`이 0인 블록만 1이다. 이전에는 늘 0x1ffffff였다.
- 수정: `RESET`은 표 203 리셋값 0x1ffffff(모든 블록이 리셋 상태)에서 시작한다. `reset()` 뒤에도 같다. 이전에는 0이었다.
- 수정: `bootFromFlash()`는 bootrom B1처럼 TIMER·IO_QSPI·PADS_QSPI만 리셋에서 푼다. 부트 2단계 진입 때 `RESET`은 bootrom 경로와 같은 0x1dffdbf다.
- 수정: GPIO pad 레지스터는 PADS_BANK0 비트로 리셋한다. IO_BANK0 비트만 켜면 pad는 그대로다.
- 수정: DMA를 리셋해도 다른 주변장치의 DREQ 레벨은 그대로다. PIO·PWM을 리셋하면 바뀐 핀 출력을 GPIO 리스너에 알린다. PWM 리셋은 출력을 low로 돌린다.
- 가정: 0→1 쓰기에서 블록이 바로 리셋값이 된다. `RESET`이 0이 되면 `RESET_DONE`이 바로 1이 된다. 리셋 중 레지스터 접근은 막지 않는다.
- 한계: JTAG·SYSINFO·TBMAN 비트는 바꿀 상태가 없어 아무것도 하지 않는다. WDSEL은 저장만 한다. PLL을 리셋해도 클록 주파수는 마지막 값을 유지한다. TIMER는 리셋 해제가 아니라 리셋을 건 시점부터 다시 센다.
