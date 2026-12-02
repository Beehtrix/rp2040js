---
'@cp949/rp2040js': patch
---

TIMER가 박자 생성기의 정수 박자(1 µs)로 센다.

- 수정: 알람이 박자 경계에서 울린다. 이전에는 시계 시각을 소수 µs로 쓰고 알람 지연의 소수 부분을 버렸다. 그래서 0.5 µs 시점에 `ALARM0`에 10을 쓰면 9500 ns에 울렸고 그때 `TIMERAWL`은 9였다. 이제 10000 ns에 울리고 `TIMERAWL`은 10이다.
- 수정: `TIMELR`·`TIMEHR`·`TIMERAWL`·`TIMERAWH`가 1 µs 미만을 버린 정수 박자다.
- 수정: WATCHDOG `TICK.ENABLE=0`이면 TIMER가 서고 대기 중인 알람도 울리지 않는다. 다시 켜면 선 자리에서 이어 세고 알람을 다시 잡는다(데이터시트 §4.6.4).
- 수정: `TICK.CYCLES`와 clk_ref에 따라 박자가 1 µs보다 느리거나 빨라지면 TIMER도 같은 속도로 센다. 예: clk_ref가 ROSC(6.5 MHz)인 동안 `CYCLES=12`이면 박자는 약 541.7 kHz다.
- 유지: `PAUSE`·`DBGPAUSE` 동작.
