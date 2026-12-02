---
'@cp949/rp2040js': minor
---

GDB 서버가 `vCont;c:N`에서 적은 스레드만 계속 실행하고 나머지 코어는 멈춰 둔다. GDB `set scheduler-locking on`의 continue가 이 형식이다. 이전에는 두 코어를 다 실행했다.

- 추가: `CoreScheduler.setDebugHalted(core, halted)`와 읽기 전용 `CoreScheduler.debugHalted`(코어 번호별 boolean 배열). 멈춘 코어는 실행 대상이 아니다. `Simulator.execute()`, `RP2040.step()`, `RP2040.stepAlone()`이 따른다. 칩 리셋으로 풀리지 않는다.
- 수정: watchdog이 `CTRL.PAUSE_DBG0`·`PAUSE_DBG1`을 따른다. 해당 코어가 디버거로 멈춘 동안 카운터를 멈춘다(데이터시트 §4.7.6). 이전에는 저장만 했다. `CTRL.ENABLE`은 카운터가 멈춰 있어도 쓴 값 그대로 읽힌다.
- Ctrl-C 정지는 멈춰 둔 스레드가 아니라 실행 중이던 스레드로 알린다.
- GDB 서버는 계속 실행 요청마다 이 값을 새로 정한다. 단계 실행(`vCont;s`)과 마지막 연결 해제는 모두 푼다.
- 없는 스레드를 계속 실행하라고 하면 `E01`로 답하고 실행하지 않는다.
- `Hc`가 `c`·`s` 패킷의 대상을 고른다. `Hc N` 뒤의 `c`는 스레드 N만 실행한다. `s` 패킷을 지원한다. 이전에는 `Hc`를 무시했고 `s`에 빈 응답을 보냈다.
- 수정: LLDB의 `vCont;c:2;s:1`에서 core0을 단계 실행하는 동안 core1도 진행한다. 이전에는 core0만 실행했다.
