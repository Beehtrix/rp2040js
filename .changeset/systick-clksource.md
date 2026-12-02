---
'@cp949/rp2040js': patch
---

SysTick이 `SYST_CSR.CLKSOURCE`를 따른다(데이터시트 §4.6.1.1). 이전에는 CLKSOURCE를 저장만 하고 카운터는 항상 clk_sys로 셌다. 그래서 리셋값 CLKSOURCE=0으로 1 µs tick 기준 RVR을 쓰는 펌웨어는 SysTick이 clk_sys/1 MHz배(125 MHz에서 125배) 빨리 울렸다.

- 수정: CLKSOURCE=0이면 SysTick이 1 MHz(watchdog microsecond tick의 공칭값)로 센다. CLKSOURCE=1이면 이전처럼 clk_sys로 센다. CLKSOURCE를 바꾸면 그때의 CVR에서 새 클록으로 이어서 센다.
- 재현: zeptoforth 1.17.2.2 `zeptoforth_full`은 RVR 99, CLKSOURCE=0으로 100 µs tick을 쓴다. 수정 전에는 SysTick 처리기만 실행해 출력이 없었고, 수정 후에는 배너와 REPL 응답을 낸다.
- 남은 차이: watchdog `TICK.CYCLES` 분주와 tick 정지(`TICK.ENABLE`=0)는 SysTick에 반영하지 않는다.
