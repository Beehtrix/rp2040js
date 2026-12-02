---
'@cp949/rp2040js': patch
---

`RP2040.reset()`이 QSPI·XIP 경로의 주변장치와 flash 칩의 휘발성 상태를 리셋값으로 돌리고 flash 데이터는 지우지 않는다(이슈 #40, 데이터시트 SSI 레지스터 표, 표 156, 표 329~336, 표 350~356).

- 수정: `reset()`이 XIP_CTRL `CTRL`, SSI 레지스터와 수신 FIFO, IO_QSPI 핀 CTRL, PADS_QSPI pad 레지스터와 `VOLTAGE_SELECT`를 리셋값으로 돌린다. 이전에는 같은 인스턴스에서 다시 시작하면 이전 실행의 XIP·QSPI 설정이 남은 채로 bootrom과 부트 2단계가 돌았다.
- 수정: `reset()`이 SPI flash 모델의 WEL을 끈다. CS가 내려간 구간에서 받던 명령은 확정하지 않고 버린다. 리셋 뒤 CS 레벨을 다시 계산한다. 상태 레지스터의 비휘발 비트(QE 등)는 그대로다.
- 동작 변경: `reset()`과 `loadBootrom()`이 `rp2040.flash`를 0xff로 지우지 않는다. flash는 생성할 때 0xff로 채운다. 이전에는 flash 이미지를 넣은 뒤 `loadBootrom()`을 부르면 이미지가 지워졌다.
- 옮길 때 주의: 같은 인스턴스에 다른 이미지를 다시 넣는 코드는 이미지를 넣기 전에 `rp2040.flash.fill(0xff)`를 부른다. 부르지 않으면 새 이미지가 덮지 않은 영역에 이전 이미지의 뒷부분과 파일시스템 내용이 남는다. MicroPython처럼 flash의 파일시스템 영역을 마운트하는 펌웨어는 이전 파일시스템을 읽는다.
- 수정: SSI `SPI_CTRLR0`의 리셋값을 0에서 데이터시트 값 0x03000000(XIP_CMD 0x03)으로 바꾼다.
- 변경 없음: VREG_AND_CHIP_RESET은 `reset()`이 바꾸지 않는다. 리셋 원인은 `vregAndChipReset.chipReset()`이 정한다.
- 지원하지 않는 것: 다른 주변장치(클록·PLL·XOSC·ROSC, RESETS·PSM, IO_BANK0·PADS_BANK0, 타이머·워치독·RTC, DMA, PIO, USB, SPI·I2C, ADC, SIO, BUSCTRL, SYSCFG `PROC0_NMI_MASK`)와 PWM의 INTR·INTE·INTF는 `reset()`이 리셋하지 않는다. 리셋 종류(POR·RUN·워치독)별 범위를 모델링해야 한다.
- 가정: `reset()`은 flash 칩도 전원이 다시 들어온 것으로 보고 휘발성 상태를 지운다. 실물의 RUN 핀 리셋은 flash 칩을 리셋하지 않는다.
