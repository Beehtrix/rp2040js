---
'@cp949/rp2040js': patch
---

I2C `IC_ENABLE`=0인 동안 쓴 `IC_DATA_CMD`를 버린다(이슈 #58, 데이터시트 §4.3.10.2.1).

- 수정: `IC_ENABLE[0]`=0이면 `IC_DATA_CMD` 쓰기가 TX FIFO에 쌓이지 않는다. `IC_TXFLR`은 0으로 남는다. 켠 뒤에도 꺼진 동안 쓴 값은 전송되지 않는다. 이전에는 TX FIFO에 남아 켜면 전송됐다. `TX_CMD_BLOCK`만 켠 상태도 꺼진 상태다. 읽기·RESTART·STOP 명령도 같다.
- 수정: 기준은 `IC_ENABLE[0]`이다(표 484 TX_EMPTY, 표 498). 전송 중에 끈 뒤 남은 전송이 끝나기 전에 쓴 값도 버린다.
- 근거: 표 484에서 꺼진 TX FIFO는 리셋 상태로 묶여 가득 차지 않는다. 그래서 버릴 때 TX_OVER가 서지 않는다(해석). 다른 오류 비트도 쓰기와 관련된 조건이 없어 세우지 않는다.
- 영향: pico-sdk `i2c_init()`·쓰기·읽기 함수와 MicroPython rp2 포트는 `enable = 1` 뒤에만 `data_cmd`를 쓴다. 그래서 SDK·MicroPython 경로는 이전과 같다.
