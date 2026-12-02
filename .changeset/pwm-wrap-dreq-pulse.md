---
'@cp949/rp2040js': patch
---

PWM wrap DMA 요청(DREQ)을 wrap마다 한 번만 낸다(데이터시트 §4.5.2.7).

- 수정 전: 첫 wrap에서 선 요청이 내려가지 않았다. DREQ_PWM_WRAPn으로 페이싱하는 DMA 채널은 첫 wrap 뒤 남은 전송을 한꺼번에 끝냈다.
- 수정 후: wrap 펄스는 한 사이클짜리 요청이다. 기다리는 DMA 채널은 wrap 한 번에 한 번 전송한다.
- 한계: wrap 때 DMA 채널이 시작 전이거나 전송 중이면 그 요청은 잃는다. 하드웨어의 요청 카운터(`CHn_DBG_CTDREQ`)는 모델링하지 않는다.
