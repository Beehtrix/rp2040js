---
'@cp949/rp2040js': patch
---

PIO `PULL`이 IfEmpty 비트를 따르게 한다(이슈 #39, 데이터시트 §3.4.7.2). 이전에는 `PULL`이 IfEmpty 비트를 읽지 않았다. autopull이 꺼져 있으면 출력 시프트 카운트가 `PULL_THRESH`에 닿기 전에도 `pull ifempty`가 TX FIFO에서 꺼냈다. 그래서 OSR에 남은 데이터를 버리고 FIFO 데이터를 먼저 소비했다.

- 수정: IfEmpty=1이면 카운트가 `PULL_THRESH` 미만일 때 OSR·TX FIFO·카운트를 바꾸지 않는다. autopull이 꺼져 있어도 같다. 이때 TX FIFO가 비어도 blocking PULL은 멈추지 않고 non-blocking PULL은 X를 복사하지 않는다.
- 변경 없음: 카운트가 임계값 이상이면 IfEmpty=0과 같다. TX FIFO에서 꺼내고, 비어 있으면 Block=1은 멈추고 Block=0은 X를 OSR에 복사한다. autopull이 켜져 있으면 IfEmpty와 관계없이 카운트가 임계값 미만인 PULL은 no-op이다.
