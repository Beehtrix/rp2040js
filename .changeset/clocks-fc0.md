---
'@cp949/rp2040js': minor
---

CLOCKS의 주파수 카운터 FC0(`0x80`~`0x9c`)를 구현한다. 이전에는 읽기가 `0xffffffff`를 돌려줘서 `STATUS.RUNNING`이 늘 1이었다. 그래서 pico-sdk `frequency_count_khz()`가 `RUNNING`을 기다리며 멈췄다.

- 추가: `FC0_REF_KHZ`, `FC0_MIN_KHZ`, `FC0_MAX_KHZ`, `FC0_DELAY`, `FC0_INTERVAL`, `FC0_SRC`, `FC0_STATUS`, `FC0_RESULT`를 표 240~247의 필드 폭과 리셋값대로 처리한다. `FC0_SRC` 쓰기가 측정을 시작하고, 측정은 쓰기 즉시 끝난다(`DONE=1`, `RUNNING=0`, `WAITING=0`).
- 추가: `FC0_SRC`가 1(`pll_sys`)·2(`pll_usb`)·3(`rosc`)·5(`xosc`)이면 소스가 동작 중일 때 `RESULT.KHZ`에 주파수를 kHz로 내림한 값을 낸다. 8(`clk_ref`)·9(`clk_sys`)·10(`clk_peri`)·12(`clk_adc`)는 클록 트리의 현재 주파수를 쓴다. `FRAC`은 0이다.
- 추가: `MIN_KHZ ≤ kHz ≤ MAX_KHZ`이면 `PASS`다. `MAX_KHZ`보다 크면 `FAST`, `MIN_KHZ`보다 작으면 `SLOW`이고 둘 다 `FAIL`이 켜진다.
- 추가: 꺼진 PLL, 꺼졌거나 dormant인 XOSC·ROSC, 지원하지 않는 값(0 `NULL`, 4 `rosc_ph`, 6·7 GPIN, 11 `clk_usb`, 13 `clk_rtc`, 14 이상)은 `DIED`·`FAIL`·`DONE`으로 끝나고 `RESULT`는 0이다.
- 가정: 데이터시트에 `FRAC` 단위가 없어 0으로 둔다. `NULL`을 `DIED`로 처리한다. `REF_KHZ`·`DELAY`·`INTERVAL`은 저장만 하고 결과에 영향이 없다. 측정은 가상 시계를 쓰지 않는다. 멈춘 소스를 고른 클록(clk_ref 등)은 마지막 주파수를 잰다.
