---
'@cp949/rp2040js': patch
---

ROSC(`0x40060000`)를 구현한다(이슈 #15). 이전에는 미구현 주변장치라 읽기가 `0xffffffff`를 돌려줬다. 그래서 SDK `rosc_disable()`이 `STATUS.STABLE`이 꺼지기를 기다리며 멈췄다.

- 추가: `CTRL`, `STATUS`, `DORMANT`는 XOSC(이슈 #11~#14)와 같은 규칙으로 동작한다. `CTRL.ENABLE`의 `DISABLE`은 `ENABLED`와 `STABLE`을 끈다. 잘못된 `ENABLE` 값(0 포함)은 발진기를 켜고 `BADWRITE`를 켠다. `DORMANT`는 coma를 쓰면 `STABLE`이 꺼지고, wake나 잘못된 값을 쓰면 켜진다. 잘못된 값은 `BADWRITE`를 켜고 `WAKE`를 읽는다. `BADWRITE`는 쓰기로 1을 쓴 비트만 지운다.
- 추가: `FREQA`, `FREQB`, `DIV`는 쓴 값을 저장만 한다. 클록 주파수에는 영향이 없다.
- 변경 없음: `PHASE`, `RANDOMBIT`, `COUNT`는 구현하지 않는다. 발진기를 꺼도 clk_ref·clk_sys의 ROSC 주파수 계산은 바뀌지 않는다.
- 가정: 칩은 ROSC로 시작하므로 리셋 직후 `ENABLED`와 `STABLE`이 켜져 있다. `CTRL` 리셋값은 `ENABLE` 필드를 0xfab(리셋값 undef)로 가정한 0xfabaa0이다. `DIV` 리셋값은 표 270 본문의 "resets to div=16"에 따라 0xab0이다.
- 가정: `CTRL.FREQ_RANGE`는 값을 검증하지 않는다. 표 266은 잘못된 값의 동작을 쓰지 않고 리셋값 0xaa0이 열거된 값(0xfa4~0xfa7)에 없다. SDK `rosc_restart()`도 `FREQ_RANGE` 0을 쓴다.
- 가정: 데이터시트 §B.2.2(RP2040-E10)는 ROSC의 `BADWRITE`를 신뢰할 수 없다고 한다. 표 266·269가 잘못된 값이라고 쓴 `ENABLE`과 `DORMANT`만 `BADWRITE`를 켜고, `FREQA`·`FREQB`·`DIV`·`PHASE`와 `FREQ_RANGE`는 켜지 않는다. SDK는 이 필드를 쓰지 않는다.
- 가정: dormant 중 `CTRL.ENABLE` 쓰기는 `ENABLED`만 켜고 `STABLE`은 wake에서 켠다(XOSC와 같다).
