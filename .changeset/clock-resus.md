---
'@cp949/rp2040js': patch
---

CLOCKS 블록에 클록 복구(RESUS)를 구현한다.

- `CLK_SYS_RESUS_CTRL`이 쓴 값(TIMEOUT[7:0], ENABLE[8], FRCE[12], CLEAR[16])을 저장하고 읽어 준다. 리셋값은 0xff다. 이전에는 쓰기를 무시하고 0xff를 읽었다.
- ENABLE이 켜진 채 clk_sys의 소스(PLL_SYS·PLL_USB·ROSC·XOSC)가 멈추면 TIMEOUT × clk_ref 주기 뒤에 clk_sys를 clk_ref로 되돌린다. `CLK_SYS_SELECTED`는 1, `CLK_SYS_RESUS_STATUS`는 1이 되고 `CLK_SYS_CTRL`은 펌웨어가 쓴 값 그대로 읽힌다. clk_sys 구독자는 새 주파수를 받는다.
- clk_ref의 뿌리 소스도 멈췄거나, clk_sys가 이미 clk_ref이거나, chip dormant 중이거나, 소스가 GPIN처럼 모델이 없으면 되돌리지 않는다.
- `CLEAR`를 쓰면 `RESUSSED`와 강제 전환을 지운다. `FRCE`는 멈춤 없이 즉시 복구한다. 이전에는 `CLK_SYS_RESUS_STATUS`가 항상 0이었다.
- CLOCKS 인터럽트(`INTR`·`INTE`·`INTF`·`INTS`, 0xb8~0xc4)를 구현한다. 비트 0(`CLK_SYS_RESUS`)이 `RESUSSED` 수준이다. `INTS`가 켜진 동안 IRQ 17(`CLOCKS`)이 올라가 있고, `CLEAR`로 `RESUSSED`를 지우면 내려간다. 이전에는 네 레지스터가 0xffffffff로 읽혔고 IRQ 17을 올리는 곳이 없었다.
- `CLK_WAKE_EN0`·`CLK_WAKE_EN1`·`CLK_SLEEP_EN0`·`CLK_SLEEP_EN1`(0xa0~0xac)이 쓴 값을 저장한다. EN0은 32비트, EN1은 [14:0]이고 리셋값은 정의된 비트가 모두 1이다. 클록 게이팅은 하지 않는다. `CLK_ENABLED0`·`CLK_ENABLED1`(0xb0, 0xb4)은 `CLK_WAKE_EN`과 같은 값을 읽는다. 이전에는 이 레지스터들이 0xffffffff로 읽혔고 쓰기는 "Unimplemented" 경고만 남겼다.
