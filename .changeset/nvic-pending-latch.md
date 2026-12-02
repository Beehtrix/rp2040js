---
'@cp949/rp2040js': patch
---

NVIC IRQ pending을 래치로 다룬다(이슈 #43, ARMv6-M NVIC). 이전에는 IRQ 라인이 low로 내려가면 pending을 지웠다. 그래서 `irq_set_pending()`으로 세운 pending이 무관한 주변장치 레지스터 쓰기 뒤 사라졌다. 예: TIMER `INTE` 쓰기가 네 알람 라인을 모두 다시 써서 `ISPR`의 TIMER_IRQ_1이 지워졌다. 인터럽트를 막은 동안 들어온 짧은 펄스도 사라졌다.

- 수정: 라인이 high이고 IRQ가 처리 중이 아니면 pending이 된다. 라인이 내려가도 pending은 남는다. pending은 예외 진입이나 `ICPR` 쓰기만 지운다.
- 수정: 처리기에서 돌아올 때 라인이 여전히 high이면 다시 pending이 된다. 처리 중에는 라인이 high여도 pending이 되지 않는다. #41의 "진입할 때 라인이 high면 다시 pending" 근사를 이 규칙으로 바꾼다.
- 수정: IRQ 진입이 HardFault로 승격하거나 lockup으로 끝나면 그 IRQ는 pending으로 남는다.
- 동작 변경: 주변장치가 라인을 올렸다 내리기 전에 CPU가 받지 못한 IRQ도 처리기가 한 번 실행된다.
- 가정: 처리 중에도 라인의 상승 에지는 pending을 세운다. 같은 high 레벨을 다시 쓰는 것은 에지가 아니다.
- 가정: `ICPR`은 처리 중이 아니고 라인이 아직 high인 IRQ의 pending을 바꾸지 않는다. 라인이 low이거나 처리 중인 IRQ의 pending은 지운다.
- 가정: ARM ARM 원문은 확인하지 않았다. 래치, 반환 시 재확인, 위 두 규칙은 Cortex-M0+ Generic User Guide 4.2.9.1의 레벨 인터럽트 설명에 근거한 해석이다.
