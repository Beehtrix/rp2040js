---
'@cp949/rp2040js': minor
---

GDB 서버가 `vCont;c:N`에서 적은 스레드만 계속 실행하고 나머지 코어는 멈춰 둔다. GDB `set scheduler-locking on`의 continue가 이 형식이다. 이전에는 두 코어를 다 실행했다.

- 추가: `CoreScheduler.debugHalted`(코어 번호별 boolean 배열). true인 코어는 실행 대상이 아니다. `Simulator.execute()`와 `RP2040.step()`이 따른다. 칩 리셋으로 풀리지 않는다.
- GDB 서버는 계속 실행 요청마다 이 값을 새로 정한다. 단계 실행(`vCont;s`)과 마지막 연결 해제는 모두 푼다.
- 없는 스레드를 계속 실행하라고 하면 `E01`로 답하고 실행하지 않는다.
