---
'@cp949/rp2040js': patch
---

SPI DMA 요청(DREQ)을 `SSPCR1.SSE`와 `SSPDMACR`로 막는다(이슈 #46, 데이터시트 §4.4.3.16, 표 527).

- 수정: TX DREQ는 SSE와 TXDMAE가 1이고 TX FIFO에 빈칸이 있을 때만 선다. RX DREQ는 SSE와 RXDMAE가 1이고 RX FIFO에 데이터가 있을 때만 선다. 이전에는 SSE·DMA enable 비트와 관계없이 FIFO 상태만 따랐다. 그래서 SPI TX DREQ로 페이싱하는 DMA 채널을 `SSPDMACR`보다 먼저 켜면 바로 전송을 시작했다.
- 수정: `SSPCR1`·`SSPDMACR` 쓰기 뒤 DREQ를 다시 계산한다.
- 수정: `SSPDMACR`는 bit 1:0만 저장한다. bit 31:2는 Reserved다.
- 영향: pico-sdk `spi_init()`은 SSE·TXDMAE·RXDMAE를 모두 켠다. 그래서 SDK 기본 경로의 동작은 이전과 같다.
- 한계: 버스트 요청(BREQ)과 DMACLR은 다루지 않는다. SSE=0이어도 `SSPDR`에 쓴 값은 전송된다.
