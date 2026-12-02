---
'@cp949/rp2040js': patch
---

PIO `PUSH`의 IfFull 비트가 autopush 설정과 관계없이 동작하게 한다(데이터시트 §3.4.6.2). 이전에는 autopush가 켜져 있을 때만 IfFull을 적용했다. autopush가 꺼져 있으면 `push iffull`이 입력 시프트 카운트가 `PUSH_THRESH`에 닿기 전에도 ISR을 RX FIFO에 넣고 ISR을 지웠다. RX FIFO가 가득 차 있으면 block은 멈추고 noblock은 `FDEBUG.RXSTALL`을 세웠다.

- 수정: IfFull=1이면 카운트가 `PUSH_THRESH` 미만일 때 ISR·RX FIFO·카운트를 바꾸지 않는다. RX FIFO가 가득 차도 멈추거나 `RXSTALL`을 세우지 않는다. `PUSH_THRESH` 0은 32로 읽는다.
- 변경 없음: IfFull=0 `PUSH`와 카운트가 임계값 이상인 `push iffull`은 이전과 같다. no-op인 `PUSH`도 side-set과 delay를 적용한다.
