---
'@cp949/rp2040js': patch
---

`RESETS.RESET` 비트를 켜면 그 블록을 리셋하고 `RESET_DONE`이 리셋에서 빠진 블록만 1로 보이게 한다(이슈 #59, 데이터시트 §2.14, 표 203, 표 205).

- 수정: `RESET` 비트가 0에서 1로 바뀌면 그 블록 주변장치를 리셋값으로 돌린다. 대응은 표 203을 따른다. 이미 1인 비트는 다시 리셋하지 않는다. 이전에는 값만 저장했다. 그래서 pico-sdk `i2c_deinit()`·`spi_deinit()`·`uart_deinit()` 뒤에도 FIFO, 인터럽트, `IC_ENABLE` 같은 상태가 남았다.
- 수정: `RESET_DONE`은 `RESET`이 0인 블록만 1이다. 이전에는 늘 0x1ffffff였다.
- 가정: `RESET`의 시작값은 표 203 리셋값(0x1ffffff) 대신 0(모든 블록이 리셋에서 풀림)이다. bootrom이 블록을 푼 뒤 상태를 근사한다. bootrom이 풀어 둔 블록을 전제로 `RESET_DONE`만 기다리는 펌웨어를 bootrom 없이 실행할 수 있다.
- 가정: 0→1 쓰기에서 블록이 바로 리셋값이 된다. `RESET`이 0이 되면 `RESET_DONE`이 바로 1이 된다. 리셋 중 레지스터 접근은 막지 않는다.
- 한계: JTAG·SYSINFO·TBMAN 비트는 바꿀 상태가 없어 아무것도 하지 않는다. GPIO pad는 `IO_BANK0` 리셋 때 함께 돌아가고, `PADS_BANK0` 비트만으로는 VOLTAGE_SELECT만 돌아간다. WDSEL은 저장만 한다. PLL을 리셋해도 클록 주파수는 마지막 값을 유지한다. DMA만 리셋하면 DREQ 레벨이 지워져, FIFO 변화가 없는 주변장치를 기다리는 채널은 다시 시작해도 멈춰 있을 수 있다.
