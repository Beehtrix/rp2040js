---
'@cp949/rp2040js': patch
---

I2C TX abort의 FIFO 처리와 `IC_TX_ABRT_SOURCE` 읽기를 데이터시트에 맞춘다(이슈 #54, 데이터시트 표 484, 표 498, 표 503, §4.3.10.4).

- 수정: TX abort는 TX FIFO와 함께 RX FIFO도 비운다. ABORT로 인한 abort도 같다. 이전에는 TX FIFO만 비웠다. 그래서 NACK 전에 받은 값이 다음 읽기에 섞일 수 있었다.
- 수정: TX_ABRT가 서 있는 동안 `IC_DATA_CMD` 쓰기는 TX FIFO에 들어가지 않는다. `IC_CLR_TX_ABRT`를 읽어 TX_ABRT를 지우면 다시 받는다. 이전에는 abort 직후 새 명령을 받아 전송했다.
- 수정: `IC_TX_ABRT_SOURCE`를 직접 읽어도 값이 바뀌지 않는다. 이전에는 bit 9 외의 비트가 지워졌다. 지우기는 `IC_CLR_TX_ABRT`·`IC_CLR_INTR` 읽기만 한다.
- 수정: `IC_ENABLE`=0이면 `TX_FLUSH_CNT`가 0이 된다. 원인 비트는 남는다.
- 수정: 진행 중인 전송이 없을 때(Idle) ABORT를 쓰면 TX FIFO를 비우고 TX_ABRT(`ABRT_USER_ABRT`)를 세운 다음 ABORT를 0으로 둔다. `TX_CMD_BLOCK`으로 멈춘 명령도 비우고 그 수를 `TX_FLUSH_CNT`에 쓴다. 이전에는 ABORT만 0으로 두고 TX_ABRT를 세우지 않았다.
- 가정: Idle ABORT의 TX_ABRT는 실물에서 확인하지 않았다. §4.3.10.4.1 4단계의 `M_TX_ABRT` 대기가 끝나도록 세운다.
- 가정: `IC_CLR_INTR` 읽기도 TX_ABRT를 지우므로 flushed 상태를 같이 푼다(표 487).
- 가정: 비활성화는 flushed 상태를 풀지 않는다. 표 484는 `IC_CLR_TX_ABRT` 읽기만 해제 조건으로 쓴다.
- 가정: ENABLE을 끄는 같은 쓰기에 ABORT를 쓰면 Idle ABORT는 무시한다.
- 영향: pico-sdk `i2c_write_blocking_internal()`·`i2c_read_blocking_internal()`은 abort 뒤 `tx_abrt_source`를 읽고 `clr_tx_abrt`를 읽은 다음 다음 전송을 시작한다. 그래서 타임아웃이 없으면 SDK 경로의 다음 전송은 이전과 같다.
