---
'@cp949/rp2040js': patch
---

UART RX DREQ를 내고 UARTDMACR(0x48)을 구현한다(이슈 #24). UART RX를 DMA로 받는 경로가 동작한다.

- 수정 전: RX DREQ를 내지 않아 DMA 채널이 UARTDR에서 읽지 못했다. TX DREQ는 UARTEN만 보고 켜졌다. UARTDMACR은 읽기·쓰기 모두 무시됐다.
- 수정 후: UARTDMACR의 RXDMAE(비트 0), TXDMAE(비트 1), DMAONERR(비트 2)를 저장하고 읽는다. 예약 비트는 0으로 읽힌다(데이터시트 §4.2.8 Table 460).
- RX DREQ는 UARTEN·RXDMAE가 1이고 RX FIFO에 문자가 하나 이상 있을 때 켜진다(§4.2.5). 문자가 도착하면 켜지고, UARTDR을 읽어 FIFO가 비면 꺼진다.
- TX DREQ는 UARTEN·TXDMAE가 1일 때 켜진다. TX FIFO는 항상 비어 있는 것으로 본다(FIFO 모델은 #22).
- 동작 변경: TXDMAE를 켜지 않고 UARTEN만 켠 펌웨어의 TX DMA는 더 이상 진행하지 않는다. 하드웨어와 같다.
- 가정: 에뮬레이터의 DREQ는 채널당 단일 요청이라 버스트 요청(UARTRXDMABREQ), UARTIFLS 워터마크, DMACLR은 다루지 않는다. DMAONERR는 오류 인터럽트(UARTEINTR)가 없어 저장만 한다.
