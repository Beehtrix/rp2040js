---
'@cp949/rp2040js': patch
---

SPI `SSPCR1.LBM`=1이면 전송한 프레임을 RX FIFO로 돌려보낸다(이슈 #53, 데이터시트 표 519).

- 수정: LBM=1이면 전송 시점의 DSS로 자른 TX 값이 RX FIFO에 들어간다. 이전에는 LBM을 저장만 했다. 그래서 값을 `onTransmit`으로 외부 장치에 보내고 RX FIFO에는 외부 장치의 응답을 넣었다.
- 수정: 루프백 프레임은 기본 `onTransmit`과 같은 시점에 바로 끝난다. SSE 게이팅, RX FIFO 가득 참(RORRIS), TXRIS·RXRIS, DREQ는 LBM=0과 같은 코드로 계산한다.
- 가정: LBM=1이면 `onTransmit`을 부르지 않는다. 표 519는 내부 연결만 쓰고 외부 핀(SSPTXD) 출력 여부는 쓰지 않는다.
- 가정: LBM은 프레임 시작 시점의 값으로 판정한다. LBM=0일 때 시작한 프레임은 외부 장치의 `completeTransmit()` 값으로 끝난다.
- 영향: pico-sdk는 LBM을 켜지 않는다. 그래서 SDK 기본 경로는 이전과 같다.
- 한계: SPI 클록 기반 전송 시간을 모델링하지 않는다. 그래서 TX·RX DMA로 9프레임 이상 루프백하면 RX DMA가 따라오기 전에 RX FIFO가 넘친다. 9번째 프레임부터 값을 잃고 RX DMA 채널은 남은 전송 수를 끝내지 못한다. 기본 `onTransmit`처럼 바로 끝내는 외부 장치에서도 같다.
