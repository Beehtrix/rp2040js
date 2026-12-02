---
'@cp949/rp2040js': minor
---

PLL가 꺼진 상태와 `CS.LOCK`을 모델링한다. XOSC·ROSC·PLL은 같은 클록 소스 인터페이스(`running`, `frequency`, `onChange`)를 구현하고 `RPClocks`가 이 객체를 본다.

- 수정: `PLL_SYS`·`PLL_USB`는 `PWR.PD`(bit 0)가 1이거나, `PWR.VCOPD`(bit 5)가 1이고 `CS.BYPASS`가 0이면 꺼진다. 꺼지면 `CS.LOCK`이 0이고 `pllSys.frequency`·`pllUsb.frequency`가 0이다. `BYPASS=1`이면 `VCOPD=1`이어도 기준 클록을 내고, 이때 `LOCK`은 0이다(데이터시트가 정하지 않아 둔 가정). `PD`와 `VCOPD`가 모두 0이면 지연 없이 `LOCK`이 1이다. 이전에는 `LOCK`이 항상 1이었고 `PWR`과 관계없이 주파수를 냈다. 리셋 직후 `PWR`은 0x2d(꺼짐)라 `LOCK`은 0이다.
- 영향: `PWR`을 쓰지 않고 `FBDIV_INT`·`PRIM`만 쓰는 호스트 코드는 PLL 주파수를 얻지 못한다. `clocks.update()`는 0 Hz를 마지막 값 유지로 처리하므로 clk_sys는 그대로 남는다. pico-sdk `pll_init()`은 `PD`·`VCOPD`를 먼저 끈다.
- 추가: 소스의 `onChange` 리스너가 예외를 던져도 나머지 리스너를 부르고, 마친 뒤 첫 예외를 다시 던진다. `clocks.onChange()`와 같은 규칙이다.
- 변경 없음: `RP2040.xoscFreq`·`roscFreq`·`pllSys`·`pllUsb`의 이름과 모양, 소비자에게 주는 주파수와 `SELECTED`.
- 가정: `LOCK`은 `PWR` 쓰기 즉시 바뀐다(데이터시트 §2.18은 LOCK 대기를 쓰지만 지연 모델이 없다). `FBDIV`·VCO 범위(750~1600 MHz)·`REFDIV=0`은 검사하지 않는다. 데이터시트가 범위 밖 `LOCK` 동작을 정하지 않는다.
