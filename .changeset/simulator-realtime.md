---
'@cp949/rp2040js': minor
---

`Simulator`에 실제 시간 맞춤을 더한다. 기본은 꺼져 있고, 끈 동안의 동작은 그대로다.

- 새 API: `simulator.realtime`을 켜면 가상 시계가 실제 경과 시간(`simulator.wallClock()`, 기본 `performance.now()`)을 앞서지 않는다. 코어가 잠든 동안 다음 알람으로 건너뛰지 않고 실제 경과 시각까지만 진행한다.
- 새 API: `simulator.realtimeMaxLagNanos`(기본 50 ms). 실제 시각보다 이보다 더 뒤처지면 넘은 시간을 버린다.
- 새 매개변수: `CoreScheduler.executeNext(clock, untilNanos)`. 실행 대상이 없을 때 시계를 `untilNanos`까지만 진행한다. 이때 알람이 없어도 `untilNanos`까지 진행한다. 생략하면 이전과 같다.
