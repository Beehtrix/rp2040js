---
'@cp949/rp2040js': patch
---

RTC 알람 인터럽트를 구현한다(데이터시트 §4.8.3, §4.8.5.4, 표 573~585). 펌웨어가 알람을 설정하고 WFI로 sleep에 들어갔다가 알람으로 깨어난다.

- 레지스터: `CLKDIV_M1`(16비트 저장), `IRQ_SETUP_0`·`IRQ_SETUP_1`(필드와 enable 저장, 예약 비트는 버림), `INTR`·`INTE`·`INTF`·`INTS`를 추가한다. 이전에는 `IRQ_SETUP_0`을 읽으면 항상 0이 나왔고 나머지 레지스터는 없었다. SDK `rtc_enable_alarm()`은 `MATCH_ACTIVE`를 폴링하므로 끝나지 않았다.
- 일치 규칙: `MATCH_ENA`가 켜져 있고 enable된 필드(year·month·day·dotw·hour·min·sec)가 모두 현재 시각과 같을 때 `INTR`이 선다. enable가 꺼진 필드는 비교하지 않는다. 그래서 초만 맞추면 매분 반복하는 알람이 된다.
- `INTR`은 수준이다. 일치하는 동안 서 있고, `MATCH_ENA`를 끄거나 일치 구간(enable된 가장 작은 단위 하나)이 끝나면 내려간다. SDK `rtc_irq_handler`가 알람을 꺼서 인터럽트를 지우는 방식과 맞다. `INTS`는 `(INTR & INTE) | INTF`이고 `IRQ.RTC`(25)로 전달한다.
- 알람 시각은 가상 시계 알람으로 예약한다. `Simulator`가 WFI 중에 다음 알람까지 시계를 건너뛰므로, 알람 시각에 코어가 `RTC_IRQ`로 깨어난다. 일치하는 시각이 없는 알람(2월 30일 등)은 약 400년을 찾아보고 예약하지 않는다.
- 동작 변경: RTC 시각을 UTC 달력으로 계산한다. 이전에는 호스트 시간대의 `Date`를 썼다. 시간대나 서머타임이 있는 호스트에서 알람이 건너뛰거나 시각이 어긋날 수 있었다. 펌웨어가 쓰고 읽는 값은 달라지지 않는다.
- 가정: `MATCH_ACTIVE`는 `MATCH_ENA`를 지연 없이 따른다(실물은 clk_rtc 영역을 건너는 지연이 있다, §4.8.4). SLEEP_EN·SLEEPDEEP은 저장만 하고, WFI는 SLEEP_EN과 관계없이 인터럽트로 깨어난다. RTC 시간은 가상 시계로 세며 clk_rtc·`CLKDIV_M1`을 따르지 않는다(이전과 같다).
- 지원하지 않는 것: RTC 알람으로 dormant에서 깨우기. 데이터시트는 dormant 중 RTC가 외부 클록(GPIN)으로 돌아야 한다고 쓴다(§4.8.5.5). 이 에뮬레이터에는 외부 클록 모델이 없고 dormant 중에는 가상 시계가 멈춘다.
