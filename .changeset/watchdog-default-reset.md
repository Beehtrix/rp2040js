---
'@cp949/rp2040js': minor
---

watchdog 만료의 기본 처리기가 칩을 리셋한다(데이터시트 §4.7.1). 이전 기본 처리기는 경고 로그만 남겨 watchdog으로 재부팅하는 펌웨어(zeptoforth `reboot`, pico-sdk `watchdog_reboot`)가 그 자리에서 멈췄다.

- 추가: `rp2040.watchdog` 필드와 `RPWatchdog` export. 이전에는 `rp2040.peripherals[0x40058]`를 캐스트해야 `onWatchdogTrigger`를 바꿀 수 있었다.
- 수정: 기본 `onWatchdogTrigger`가 `rp2040.reset()`을 부른다. 타이머 만료와 `CTRL.TRIGGER` 쓰기 모두 같다. lockup도 풀린다.
- 근사: 리셋 범위는 `rp2040.reset()`과 같다. PSM·RESETS의 WDSEL 선택은 따르지 않는다.
- 변경 없음: watchdog 자신의 SCRATCH·REASON·CTRL·LOAD는 리셋하지 않는다. §4.7.4에 따라 SCRATCH는 soft reset 뒤에도 남는다. 나머지 레지스터의 처리는 데이터시트에 적혀 있지 않다.
- 이전 동작이 필요하면 `rp2040.watchdog.onWatchdogTrigger`를 바꾼다.
