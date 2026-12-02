---
'@cp949/rp2040js': patch
---

SysTick, ICSR, NVIC `ISPR`로 pending된 예외가 WFI·WFE 대기를 풀도록 깨우기 경로를 한 곳으로 모으고 SCR을 구현한다(이슈 #37, 데이터시트 §2.4.2.8.2·§2.4.2.8.3, 표 109). 이전에는 새 IRQ 라인 상승만 대기를 풀었다. 그래서 SysTick으로 깨어나는 `__WFI()` 루프가 멈췄다.

- 수정: 예외의 pending·enable·우선순위가 바뀌면 `CortexM0Core.exceptionStateChanged()`가 대기 해제를 판단한다. IRQ 라인(`setInterrupt`), SysTick 알람, ICSR `NMIPENDSET`·`PENDSVSET`·`PENDSTSET`, NVIC `ISPR`·`ISER`, 우선순위 레지스터(`IPR`·`SHPR2`·`SHPR3`) 쓰기가 이 메서드를 부른다.
- 수정: WFI는 PRIMASK를 무시했을 때 현재 활성 예외를 선점할 우선순위의 pending 예외가 있으면 끝난다. 진입할 때 이미 pending이어도 잠들지 않는다. PRIMASK=1이면 깨어나기만 하고 예외는 받지 않는다. 이전에는 PRIMASK=1에서도 깨운 예외를 바로 받았다.
- 수정: 핸들러 모드의 WFI는 활성 예외보다 높은 우선순위의 예외로만 풀린다. 이전에는 PRIMASK=0이면 같거나 낮은 우선순위의 IRQ도 대기를 풀고 중첩 진입했다.
- 수정: NMI 처리 중 ICSR `NMIPENDSET`을 쓰면 NMI가 반환할 때까지 pending으로 남는다. 이전에는 다음 명령에서 NMI로 다시 들어갔다.
- 수정: 깨운 예외는 다음 명령 경계에서 실행 우선순위대로 받는다. 이전에는 `setInterrupt()` 안에서 바로 예외로 진입했다.
- 추가: SCR(`0xe000ed10`)은 `SEVONPEND`·`SLEEPDEEP`·`SLEEPONEXIT`를 저장한다. `SEVONPEND`가 켜져 있으면 비활성 IRQ를 포함해 새로 pending된 예외가 이벤트 레지스터를 세워 WFE 대기를 풀고, 대기 전이면 다음 WFE를 바로 끝낸다.
- 수정: WFE 대기는 이벤트 레지스터나 지금 선점할 수 있는 pending 예외로 끝난다. `core.reset()`은 이벤트 레지스터와 SCR을 지운다.
- 가정: WFE의 "선점하는 예외"는 PRIMASK를 포함해 판단한다. 데이터시트는 WFI에만 PRIMASK 조건을 붙인다.
- 가정: WFE를 깨운 사건이 세운 이벤트 레지스터는 남는다. 그 사건으로 예외를 받지 않으면 다음 WFE가 바로 끝난다. 데이터시트는 wakeup event가 레지스터를 세우고 WFE 명령이 지운다고만 쓰며 깨어난 뒤의 값은 쓰지 않는다.
- 변경 없음: `SLEEPDEEP`·`SLEEPONEXIT`는 저장만 한다. SEV는 이벤트를 만들지 않는다.
