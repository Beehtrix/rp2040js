---
'@cp949/rp2040js': patch
---

ADC DMA 요청(DREQ)을 `FCS`의 `DREQ_EN`과 `THRESH`에 맞춰 계산한다(데이터시트 §4.9.6 `FCS`).

- 수정 전: `FCS` 쓰기가 DREQ를 다시 계산하지 않았다. FIFO에 데이터가 있는 채로 `DREQ_EN`을 켜면 다음 변환 전까지 요청이 서지 않았다. `DREQ_EN`을 끄거나 `THRESH`를 올려도 이미 선 요청이 남아 DMA가 계속 읽었다.
- 수정 후: DREQ는 `DREQ_EN`이 1이고 FIFO 수준이 `THRESH` 이상일 때만 선다. `FCS` 쓰기, 변환 완료, `FIFO` 읽기에서 다시 계산한다.
