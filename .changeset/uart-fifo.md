---
'@cp949/rp2040js': patch
---

UART에 TX FIFO, 프레임 전송 시간, BUSY, RX FIFO 오버런을 구현한다(데이터시트 §4.2.2.4, §4.2.2.5, §4.2.3.2.4, 표 447~449, 이슈 #22).

- UARTDR에 쓴 문자는 TX FIFO를 거쳐 프레임 시간(IBRD·FBRD·LCR_H의 WLEN·PEN·STP2, clk_peri 기준)이 지난 뒤 `onByte`로 나간다. 이전에는 쓰는 즉시 나갔다. IBRD가 0이면 시간을 계산할 수 없어 예전처럼 즉시 나간다.
- TX·RX FIFO는 32칸이고 FEN=0이면 1칸이다. TX FIFO가 가득 찬 뒤 쓴 문자는 버려진다. UARTFR의 TXFF, TXFE, BUSY가 FIFO와 시프트 레지스터 상태를 따른다. BUSY가 켜져 있으면 `uart_tx_wait_blocking`이 기다린다.
- UARTEN 또는 TXE가 꺼져 있으면 전송하지 않고 문자가 FIFO에 남는다. 켜면 이어서 나간다.
- TXINTR는 TX FIFO가 UARTIFLS.TXIFLSEL 기준(리셋값은 절반, 16칸) 이하로 내려가는 순간 켜지고 기준을 넘으면 꺼진다. FEN=0이면 쓴 문자가 holding register를 떠나 비는 순간 켜진다. 리셋 직후와 데이터를 쓰기 전에는 꺼져 있다(§4.2.6.3 Note, 표 457). 이전에는 항상 켜져 있었다.
- UARTIFLS를 읽고 쓸 수 있다. TXIFLSEL은 TX 인터럽트 기준을 정한다. RXIFLSEL은 저장만 한다.
- TX DREQ는 TX FIFO에 빈 칸이 있을 때만 켜진다. 가득 차면 꺼지고 문자가 나가 칸이 생기면 다시 켜진다.
- RX FIFO가 가득 차면 새 문자를 버리고 UARTRSR.OE(UARTECR 쓰기로 해제)와 OEINTR(UARTICR로 해제)를 켠다. UARTDR.OE(비트 11)는 자리가 난 뒤 처음 들어온 문자에 붙는다.
- `feedByte`는 UARTEN 또는 RXE가 꺼져 있으면 문자를 받지 않는다.
- `RP2040.reset()`이 UART 레지스터, FIFO, 전송 중인 프레임, DMA 요청을 리셋한다. 호스트 콜백(`onByte`, `onBaudRateChange`)은 유지한다.
- 데이터시트에 없어 정한 가정:
  - TXIFLSEL의 reserved 값(0b101~0b111)은 7/8(28칸)로 둔다.
  - RX 인터럽트 기준은 바꾸지 않았다. 수신 타임아웃(RTINTR)이 없어 문자가 하나 이상이면 RXINTR가 켜진다.
  - 프레임 시간은 프레임을 시작할 때 계산한다. 프레임 도중 분주기나 clk_peri가 바뀌어도 그 프레임은 바뀌지 않는다.
  - 문자가 FIFO에서 시프트 레지스터로 옮겨지는 시간은 0이다. 문자 하나를 쓰면 TXFE가 바로 켜지고 BUSY는 프레임이 끝날 때까지 켜져 있다.
  - FEN을 바꿔 FIFO 깊이가 달라지면 FIFO에 있던 문자는 버려진다.
