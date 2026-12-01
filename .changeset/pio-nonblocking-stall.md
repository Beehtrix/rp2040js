---
'@cp949/rp2040js': patch
---

PIO non-blocking PULL·PUSH의 `FDEBUG` STALL 플래그를 데이터시트에 맞춘다(이슈 #28).

- non-blocking PULL은 빈 TX FIFO에서 `TXSTALL`을 세우지 않는다. 데이터시트는 blocking PULL과 autopull OUT의 멈춤만 정의한다.
- non-blocking PUSH가 가득 찬 RX FIFO에서 세운 `RXSTALL`은 write-1-to-clear로 지워진다. 상태 머신은 멈추지 않았고, 버려진 데이터는 한 번의 사건이다(§3.4.6.2).
- 가정: non-blocking PULL이 `TXSTALL`을 세우지 않는다는 근거는 데이터시트가 `RXSTALL`에만 non-blocking 문장을 둔 비대칭이다. 실물 하드웨어로 확인하지 않았다.
