---
'@cp949/rp2040js': patch
---

`Timer32PeriodicAlarm`이 알람 직후 카운터가 아직 target과 같으면 다음 알람을 한 주기 뒤로 잡는다. 이전에는 다음 알람을 0ns 뒤로 잡았다. 그래서 같은 시각의 알람이 끝없이 울려 `SimulationClock.tick()`이 끝나지 않고 Node 이벤트 루프가 멈췄다.

- 재현: watchdog을 켜 두고 `onWatchdogTrigger`가 칩을 리셋하지 않으면 만료 시점에 멈췄다(이 수정 당시 기본 처리기는 경고만 남겼다). PicoMite 6.03.00 UF2가 이 경로로 멈췄다.
- 같은 결함이 있던 경로: Decrement 모드 전체, TOP이 0xffffffff인 Increment 모드, 알람 콜백이 SysTick 카운터를 RVR 0으로 다시 싣는 경우.
- 수정: 알람 직후 재예약에서 남은 사이클이 0이면 TOP+1 사이클 뒤로 잡는다.
- 변경 없음: 알람을 켜거나 카운터·target을 바꾼 시점에 카운터가 target과 같으면 바로 울린다. SysTick은 CVR 0에서 켜면 바로 RVR을 다시 싣는다.
