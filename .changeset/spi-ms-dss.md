---
'@cp949/rp2040js': patch
---

SPI `masterMode`가 `SSPCR1.MS`를 읽게 하고, SSE=1일 때 MS 쓰기를 막고, `SSPDR` 송신 값은 전송 시점, 수신 값은 수신 완료 시점의 데이터 크기로 자른다(이슈 #49, 데이터시트 표 519, 표 520).

- 수정: `RPSPI.masterMode`는 `SSPCR1.MS`=0일 때 true다. 이전에는 `SSPCR0` bit 2(DSS의 일부)를 읽어 8비트 프레임이면 마스터 모드에서도 false였다.
- 수정: 쓰기 직전 SSE=1이면 `SSPCR1` 쓰기의 MS 비트를 무시한다. SSE=0에서 SSE와 MS를 한 번에 쓰면 MS가 반영된다.
- 가정: 판정은 쓰기 직전 SSE로 한다. 그래서 SSE를 끄는 같은 쓰기의 MS 변경도 무시한다.
- 수정: `SSPDR` 쓰기는 bit 15:0을 TX FIFO에 넣는다. DSS는 전송할 때 적용해 상위 비트를 버린다. `RPSPI.txFIFO`를 직접 읽으면 DSS 밖의 상위 비트가 보인다. 이전에는 쓰는 시점의 DSS로 잘랐다. 그래서 SSE=0에서 미리 채운 뒤 `SSPCR0`을 설정하면 값이 잘렸다.
- 수정: `completeTransmit(rxValue)`는 수신 완료 시점의 DSS 크기 밖 상위 비트를 버리고 RX FIFO에 넣는다(표 520 "The receive logic automatically right-justifies"). 이전에는 넘긴 값을 그대로 넣어 `SSPDR` 읽기에 DSS 밖 비트와 bit 31:16이 보였다.
- 가정: 프레임 중 DSS가 바뀌는 경우는 데이터시트에 없어 수신 완료 시점의 DSS로 자른다.
- 영향: pico-sdk `spi_init()`은 모든 버전에서 `SSPCR0`을 설정한 뒤 SSE를 켠다. 그래서 init 경로는 이전과 같다.
- 영향: pico-sdk 1.5.1 이상의 `spi_set_slave()`·`spi_set_format()`은 SSE를 끈 뒤 MS·`SSPCR0`을 바꾸고 다시 켠다. 1.5.0 이하의 `spi_set_slave()`는 SSE를 끄지 않아, `spi_init()` 뒤에 부르면 MS 변경이 무시된다. 데이터시트 표 519와 같은 동작이다.
