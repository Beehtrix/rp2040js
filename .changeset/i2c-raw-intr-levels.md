---
'@cp949/rp2040js': patch
---

I2C raw 인터럽트 `TX_EMPTY`·`RX_FULL`이 FIFO 수준과 `IC_ENABLE`을 따르고, `IC_ENABLE`=0이 상태 비트를 지운다(이슈 #45, 데이터시트 표 484).

- 수정: `TX_EMPTY`는 I2C가 켜져 있고 TX FIFO 수준이 `IC_TX_TL` 이하일 때 1이다. `IC_CON.TX_EMPTY_CTRL`이 켜져 있으면 마지막으로 꺼낸 명령의 전송도 끝나야 한다(pico-sdk `i2c_init()`이 켠다). 이전에는 `IC_ENABLE`=1 직후 빈 FIFO에서도 0이었고, I2C를 끈 뒤에도 1로 남았다. 주소 NACK로 TX FIFO를 비운 뒤에도 0이었다.
- 수정: `RX_FULL`은 I2C가 켜져 있고 RX FIFO 수준이 `IC_RX_TL`보다 클 때 1이다. 수준이 `IC_RX_TL` 이하가 되거나 `IC_RX_TL`을 올리면 꺼진다. 이전에는 `IC_DATA_CMD`를 한 번 읽으면 수준과 관계없이 꺼졌고, I2C를 끈 뒤에도 남았다.
- 수정: `IC_ENABLE`=0은 `TX_OVER`·`RX_OVER`·`RX_UNDER`·`ACTIVITY`·`GEN_CALL`을 지운다. `TX_ABRT`·`START_DET`·`STOP_DET`는 남는다. IRQ 라인은 위 값과 `IC_INTR_MASK`로 다시 계산한다.
- 추가: `RPI2C.rawStatus`가 `IC_RAW_INTR_STAT` 값을 돌려준다. `intRaw`는 저장한 사건 비트만 담는다.
- 한계: 꺼진 동안의 상태 머신 활동은 보지 않는다. `IC_ENABLE`=0을 쓰면 `TX_EMPTY`는 바로 0이 되고 상태 비트도 바로 지운다. 진행 중이던 외부 콜백(`completeWrite()` 등)은 계속 실행된다.
- 한계: 꺼진 동안에도 `IC_DATA_CMD` 쓰기와 늦게 온 읽기 데이터가 FIFO에 들어간다. abort는 TX FIFO만 비운다.
