---
'@cp949/rp2040js': patch
---

NVIC `ICPR`과 IRQ 예외 진입이 하드웨어 IRQ의 pending을 지우고, ICSR의 pending 표시가 enable 레지스터를 반영한다(이슈 #41, ARMv6-M NVIC, 데이터시트 표 106).

- 수정: `ICPR` 쓰기는 쓴 비트의 pending을 지운다. 라인이 high인 레벨 IRQ는 다시 pending이 된다. 이전에는 IRQ 0~24의 pending을 지우지 못했다. 하드웨어 IRQ 중 RTC(IRQ 25)만 라인과 관계없이 지웠다. 그래서 `ISPR`로 세운 하드웨어 IRQ를 `irq_clear()`로 지울 수 없었다.
- 수정: IRQ 예외 진입이 그 IRQ의 pending을 지운다. 라인이 high이면 다시 pending이 된다. ARMv6-M은 처리기에서 돌아올 때 라인을 다시 읽으므로, 처리기 안에서 그 IRQ가 pending으로 보이는 점은 근사다. 이전에는 하드웨어 IRQ의 pending을 남겨 `ISPR`로 세운 IRQ가 처리기에서 돌아온 뒤 다시 들어갔다.
- 수정: ICSR `VECTPENDING`이 enable되지 않은 IRQ의 번호를 보고하지 않는다. PRIMASK는 이전처럼 반영하지 않는다(표 106).
- 수정: ICSR `ISRPENDING`은 enable된 외부 IRQ의 pending만 센다. 이전에는 PendSV·SysTick·SVCall pending과 enable되지 않은 IRQ도 셌다.
- 가정: `ISRPENDING`도 `VECTPENDING`처럼 enable 레지스터를 반영한다. 표 106은 "External interrupt pending flag"라고만 쓴다.
- 변경 없음: 라인이 low로 내려가면(`setInterrupt(irq, false)`) 그 IRQ의 pending을 지운다. ARMv6-M과 다르다. 하드웨어는 진입이나 ICPR까지 pending을 래치한다. #37 깨우기 경로와 #38 리셋 초기화는 그대로다.
