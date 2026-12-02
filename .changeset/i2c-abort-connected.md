---
'@cp949/rp2040js': patch
---

I2C 마스터가 STOP 없이 버스를 잡고 다음 명령을 기다릴 때(Connected, busy=false) `IC_ENABLE.ABORT`를 쓰면 STOP을 내고 Idle로 돌아간다(이슈 #51, 데이터시트 §4.3.10.4, 표 498).

- 수정: Connected·busy=false에서 ABORT를 쓰면 바로 `onStop`을 부른다. 이전에는 STOP을 내지 않아 Connected에 남았다. ABORT 비트와 `IC_STATUS.ACTIVITY`도 남았다. 다음 `IC_DATA_CMD`는 START 없이 바이트를 보냈다.
- 수정: ABORT는 STOP 완료 뒤 TX FIFO를 비우고 TX_ABRT(`ABRT_USER_ABRT`)를 세운 다음 0이 된다. 전송 중(busy=true) ABORT도 같은 순서다. 이전에는 ABORT를 쓰는 즉시 TX FIFO를 비우고 TX_ABRT를 세웠다.
- 수정: ENABLE이 이미 1이 아니면 ABORT 쓰기를 무시한다.
- 수정: abort가 `IC_TX_ABRT_SOURCE.TX_FLUSH_CNT`(bit 31:23)를 지우고 다시 쓴다. 이전에는 shift 없는 마스크로 bit 8:0을 지웠다. 그래서 읽어서 지우기 전에 abort가 다시 나면 앞의 원인 비트가 지워졌고, 앞의 TX_FLUSH_CNT 비트는 지워지지 않고 OR로 쌓였다.
- 수정: TX_ABRT가 서 있는 동안 다시 abort가 나도 비운 항목이 없으면 TX_FLUSH_CNT를 덮지 않는다. 그래서 ABORT 중 주소·데이터 NACK가 나면 NACK가 비운 수가 남는다.
- 가정: 진행 중인 전송이 없으면(Idle) ABORT는 STOP 없이 바로 0이 되고 TX_ABRT를 세우지 않는다. 데이터시트는 이 경우를 따로 쓰지 않는다.
- 가정: ABORT 대기 중 `arbitrationLost()`가 오면 ABORT를 끝내고 `ABRT_USER_ABRT`를 함께 남긴다.
- 영향: pico-sdk `hardware_i2c`와 MicroPython rp2 포트는 ABORT를 쓰지 않는다.
