---
'@cp949/rp2040js': patch
---

GPIO `CTRL`의 IRQOVER를 바꾸면 IRQ 13 라인을 바로 다시 계산한다(데이터시트 표 285 `IRQTOPROC`, 이슈 #62).

- 수정 전: IRQOVER를 써도 다음 입력 변화나 INTE·INTF 쓰기 전까지 core0·core1의 IRQ 13 라인이 이전 값으로 남았다.
- 수정 후: IRQOVER가 바뀐 `CTRL` 쓰기에서 두 코어의 라인을 다시 계산한다. IRQOVER가 같은 쓰기는 다시 계산하지 않는다.
