---
'@cp949/rp2040js': patch
---

TIMER가 `DBGPAUSE`를 따른다(데이터시트 §4.6.5). 리셋값 0x6에서는 어느 코어든 디버거로 멈춘 동안(`CoreScheduler.debugHalted`) 카운터와 알람이 멈춘다. 이전에는 `DBGPAUSE`를 구현하지 않았다.

- 동작 변경: GDB `vCont;c:N`으로 한 코어만 실행하는 동안 TIMER가 멈춘다. 실행 중인 코어의 TIMER 대기(`sleep_ms` 등)는 멈춘 코어를 풀 때까지 끝나지 않는다. 실물과 같다. 막으려면 펌웨어가 `DBGPAUSE`에 0을 쓴다.
- `DBGPAUSE`는 비트 1·2(DBG0·DBG1)만 쓸 수 있다. 비트 0은 예약이라 0으로 읽는다. 리셋값은 0x6이다. pico-sdk `TIMER_DBGPAUSE_RESET`(0x7)은 예약 비트를 포함해 따르지 않는다.
- `PAUSE` 레지스터는 펌웨어가 쓴 값만 읽힌다. 디버거 정지로 멈춘 것은 보이지 않는다.
- 수정: `Simulator.execute()` 실행 중 예외가 나면 멈춘 상태(`executing` false)로 남는다. 이전에는 다음 실행을 예약하지 않은 채 실행 중으로 남아 GDB 서버가 `execute()`를 다시 부르지 않았다.
