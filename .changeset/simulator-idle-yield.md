---
'@cp949/rp2040js': patch
---

가상 시계 알람이 없을 때 코어가 WFI·WFE로 대기 중이거나 lockup이면 `Simulator.execute()`가 시계를 진행하지 않는 바쁜 루프를 돌던 문제를 고친다(이슈 #33).

- 수정: 알람이 없고 코어가 진행할 수 없으면 루프를 끝내고 `setTimeout`으로 양보한다. dormant 대기와 같은 방식이다. 이전에는 타이머 실행마다 시계 진행(`tick(0)`)을 100만 번 불러 호스트 CPU를 계속 썼다.
- 외부 입력이 코어를 풀면 다음 타이머 실행에서 이어 간다. NVIC에서 활성화된 외부 IRQ 라인(GPIO 입력, UART 수신 등)이 새로 올라오면 대기를 푼다. `core.reset()`은 lockup과 대기를 푼다.
- 수정: `core.reset()`이 WFI·WFE 대기(`waiting`)를 지운다. 이전에는 WFI 중 리셋해도 대기가 남아 알람이 없으면 다시 실행되지 않았다. dormant는 이전처럼 리셋으로 풀리지 않는다.
- 알람이 있으면 이전처럼 다음 알람까지 시계를 건너뛴다.
- 한계: 대기 중에는 `setTimeout(0)` 간격으로 상태를 다시 확인한다. 외부 입력에는 다음 타이머 실행에서 반응한다.
- 한계: SysTick, ICSR의 NMI·PendSV·SysTick pending, NVIC `ISPR` 쓰기는 대기를 풀지 않는다. 이 동작은 이번 변경 전과 같다.
