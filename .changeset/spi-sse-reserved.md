---
'@cp949/rp2040js': patch
---

SPI가 `SSPCR1.SSE`=0일 때 전송하지 않게 하고 제어 레지스터의 Reserved 비트를 저장하지 않는다(이슈 #48, 데이터시트 §4.4.3.3, 표 518, 표 519, 표 523).

- 수정: SSE=0이면 `SSPDR`에 쓴 값은 TX FIFO에 남고 `onTransmit`을 부르지 않는다. 이전에는 SSE와 관계없이 바로 전송했다.
- 수정: SSE가 1이 되면 TX FIFO에 기다리던 값을 순서대로 보낸다. SSE를 켜는 쓰기에서 #46의 TX DREQ도 선다. DMA 값은 CPU가 미리 쓴 값 뒤에 이어진다.
- 수정: `SSPCR0`은 bit 15:0, `SSPCR1`·`SSPIMSC`는 bit 3:0만 저장한다. Reserved 비트는 0으로 읽는다.
- 가정: 전송 중 SSE를 끄면 진행 중 프레임은 `completeTransmit()`으로 끝나고 받은 값은 RX FIFO에 들어간다. 다음 프레임은 SSE를 다시 켤 때 시작한다.
- 영향: pico-sdk `spi_init()`은 SSE를 켠 뒤 전송하고 Reserved 비트를 쓰지 않는다. 그래서 SDK 기본 경로는 이전과 같다.
