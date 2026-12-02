---
'@cp949/rp2040js': patch
---

DMA 전송 시퀀스의 수명 규칙(BUSY, 남은 전송 수, 완료, 중단)을 바로잡는다.

- 길이 0(`TRANS_COUNT`=0)으로 트리거하면 BUSY가 영구히 남던 결함을 고친다. BUSY를 켜고 0 ns 뒤 전송 없이 완료한다. 완료 인터럽트와 `CHAIN_TO` 시작은 일반 완료와 같다.
- 길이 0으로 트리거되어 BUSY가 남은 채널에서 `CTRL`을 다시 쓰거나 DREQ가 올라도 가짜 전송을 하지 않는다. `TRANS_COUNT`는 음수가 되지 않는다.
- `CHAN_ABORT`가 `TRANS_COUNT`를 0으로 지운다.
- `CTRL` 쓰기로 TREQ가 바뀌면 이미 걸린 전송 알람을 새 TREQ에 맞춘다. DREQ를 기다리는 TREQ이면 알람을 지운다.
- 전송 중에 채널 자신의 EN을 끄거나 중단하면 다음 전송을 예약하지 않는다.
- 전송 중에 채널을 중단하고 다시 시작하면 새 시퀀스가 `TRANS_COUNT`에 쓴 수만큼 전송한다. 이전에는 중단 전에 하던 전송이 새 시퀀스에서 하나 빠졌고, 길이 0으로 다시 시작하면 `TRANS_COUNT`가 -1로 남았다.
- `CHAN_ABORT`, `MULTI_CHAN_TRIGGER`, `FIFO_LEVELS`를 읽으면 0이다. 이전에는 0xffffffff이라 `CHAN_ABORT` SET 별칭에 1을 쓰면 12채널이 모두 중단되고 `MULTI_CHAN_TRIGGER` SET 별칭에 1을 쓰면 12채널이 모두 시작했다. SET·XOR·CLR 별칭은 이제 0을 기준으로 계산한다.
