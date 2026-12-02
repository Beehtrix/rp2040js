---
'@cp949/rp2040js': patch
---

watchdog과 SysTick(`CLKSOURCE=0`)이 박자 생성기를 따른다. 둘은 이전에 1 MHz를 상수로 썼다.

- 수정: watchdog 카운터가 `TICK.CYCLES`와 clk_ref로 정해진 박자 주파수의 2배(errata RP2040-E1: 박자마다 두 번 줄어든다)로 준다. 박자가 바뀌면 그때의 카운터 값에서 이어서 준다.
- 수정: `TICK.ENABLE=0`이면 watchdog 카운터가 선다. 다시 켜면 이어서 준다. 리셋 직후 `TICK`은 `ENABLE=1`, `CYCLES=0`(공칭 1 µs)이라 기본 동작은 같다.
- 수정: SysTick이 `CLKSOURCE=0`일 때 박자 생성기의 정수 박자를 센다. `TICK.CYCLES`·clk_ref에 따라 느리거나 빠르게 줄고, `TICK.ENABLE=0`이면 선다. `CLKSOURCE=1`은 그대로 clk_sys를 센다.
- 영향: clk_ref가 ROSC(6.5 MHz)인 동안 `TICK`에 `CYCLES=12`를 쓰는 펌웨어는 박자가 약 541.7 kHz라 TIMER·SysTick·watchdog이 하드웨어대로 1 µs보다 느리게 센다. 펌웨어가 clk_ref를 XOSC로 바꾸면 1 MHz가 된다.
