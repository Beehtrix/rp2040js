---
'@cp949/rp2040js': patch
---

PIO `SHIFTCTRL.FJOIN_TX`·`FJOIN_RX`가 FIFO 깊이를 바꾸도록 고친다(이슈 #18, upstream `wokwi/rp2040js #72`). 이전에는 SHIFTCTRL 값을 저장만 하고 FIFO를 4칸으로 고정했다.

- 수정: `FJOIN_TX`(bit 30)를 켜면 TX FIFO가 8칸, RX FIFO가 0칸이다. `FJOIN_RX`(bit 31)는 반대다. 두 비트를 모두 켜면 두 FIFO 모두 0칸이다. 0칸 FIFO는 FSTAT에서 FULL과 EMPTY가 함께 켜진다(표 392, §3.5.3).
- 수정: FJOIN 비트가 바뀌면 두 FIFO의 내용을 버린다. TX 합치기에서 TX·RX 모두 합치기로 바꿀 때처럼 깊이가 같아도 비운다. 같은 값을 다시 쓰면 비우지 않는다.
- 수정: FIFO 깊이가 바뀌면 FSTAT, FLEVEL, INTR, NVIC, DMA DREQ가 새 상태를 반영한다.
- 수정: `pio.spec.ts`의 `FJOIN_RX` 상수가 bit 30(실제로는 FJOIN_TX)이었다. 표 392에 맞춰 이름을 고친다.
- 추가: 내부 `FIFO`에 `capacity`를 둔다. 기본값은 버퍼 크기와 같아 UART·SPI·I2C·ADC·CDC 동작은 그대로다. `capacity`를 바꾸면 저장된 항목을 버린다.
- 가정: 0칸 FIFO에서 `TXF` 쓰기는 FDEBUG.TXOVER, `RXF` 읽기는 FDEBUG.RXUNDER를 세운다. 데이터시트가 직접 쓰지 않으며 가득 찬·빈 FIFO와 같은 경로를 따른다.
- 가정: SM 재시작(CTRL.SM_RESTART)은 SHIFTCTRL의 FJOIN을 건드리지 않는다.
