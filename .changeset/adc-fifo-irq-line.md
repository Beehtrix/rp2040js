---
'@cp949/rp2040js': patch
---

ADC `FIFO` 읽기 뒤에 `ADC_FIFO` IRQ 라인을 다시 계산한다. 근거는 데이터시트 §4.9.2.6이다. FIFO를 `FCS.THRESH`보다 낮게 비우면 인터럽트가 지워진다.

- 수정: `FIFO` 읽기가 DMA 요청만 다시 계산하고 IRQ 라인은 다시 계산하지 않았다. `INTE`로 켠 채 FIFO를 비워도 `ADC_FIFO` 라인이 높게 남았다.
