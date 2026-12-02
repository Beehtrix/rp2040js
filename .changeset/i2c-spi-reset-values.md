---
'@cp949/rp2040js': patch
---

I2C `IC_INTR_MASK`와 SPI `SSPRIS.TXRIS`의 리셋값을 데이터시트에 맞춘다(이슈 #44, 데이터시트 표 483, 표 524).

- 수정: I2C `IC_INTR_MASK`는 생성 직후와 `reset()` 뒤 0x8ff(M_GEN_CALL, M_RX_DONE~M_RX_UNDER)를 읽는다.
- 수정: I2C `IC_INTR_MASK` 쓰기가 bit 12:0을 저장하고 IRQ 라인을 다시 계산한다. 이전에는 쓰기를 무시해 마스크가 늘 0이었고, `IC_INTR_STAT`와 IRQ 라인에 인터럽트가 나타나지 않았다.
- 수정: SPI `SSPRIS`는 생성 직후와 `reset()` 뒤 TXRIS(0x8)를 읽는다. TX FIFO가 비어 반 이하이기 때문이다. `SSPMIS`와 IRQ 라인도 이 값으로 계산한다.
- 한계: I2C raw 인터럽트(TX_EMPTY, RX_FULL 등)는 데이터시트처럼 FIFO 레벨·`IC_ENABLE`에 따라 자동으로 내려가지 않는다. 마스크가 켜져 있으면 IRQ 라인이 실물과 다르게 high로 남을 수 있다.
- 변경 없음: PLL `CS.LOCK`은 이전처럼 1로 읽는다. 리셋 직후 클록을 125 MHz로 두는 모델의 가정과 맞다.
