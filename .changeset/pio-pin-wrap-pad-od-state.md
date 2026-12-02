---
'@cp949/rp2040js': patch
---

PIO 핀 범위가 GPIO31을 넘으면 GPIO0으로 이어지고, pad OD가 켜진 핀은 리스너에 입력 상태로 알린다.

- PIO: `OUT`·`SET`·side-set의 핀 범위가 GPIO31 다음 GPIO0으로 이어진다(§3.5.6.1). 이전에는 넘친 비트가 사라졌고, `OUT_COUNT`가 32이면 `OUT_BASE`와 관계없이 회전하지 않았다.
- GPIO: `GPIOPin.value`와 리스너 알림이 pad OD(표 346)를 반영한다. 이전에는 OD가 켜져도 출력 상태로 알렸다. 입력 값 계산은 이미 OD를 반영하고 있었다.
