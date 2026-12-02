---
'@cp949/rp2040js': patch
---

코어 리셋이 NVIC·SCB 상태와 VTOR을 리셋값으로 돌리고, 예외 진입이 PC에서 Thumb 비트를 지운다(이슈 #38, ARMv6-M B1.5.5·B1.5.6).

- 수정: `core.reset()`이 VTOR을 0으로 돌린 뒤 0번지 벡터 테이블에서 SP·PC를 읽는다. 이전에는 펌웨어가 바꾼 VTOR에서 리셋 벡터를 읽었다.
- 수정: `core.reset()`이 NVIC enable, IRQ 우선순위, SHPR2·SHPR3, ICSR의 NMI·PendSV·SysTick pending, SVCall pending, `ISPR`로 세운 pending을 지운다. SysTick도 멈추고 `SYST_CSR`를 0으로 돌린다. 이전에는 리셋 뒤 이전 pending IRQ를 바로 받을 수 있었다.
- 주변장치가 high로 유지하는 IRQ 라인은 리셋 뒤 다시 pending이 된다. 이 모델에서 하드웨어 IRQ의 pending은 라인 레벨을 따른다. 코어 리셋은 주변장치를 리셋하지 않는다.
- 수정: 예외 진입이 벡터의 bit 0을 지운 주소를 PC에 둔다. 이전에는 PC와 GDB 표시에 bit 0이 남았다. 처리기에서 PC를 읽는 `MOV`·`ADD`(상위 레지스터) 결과도 1 컸다.
- 옮길 때 주의: 부트 ROM 없이 `bootFromFlash()`나 `core.PC`로 시작한 경우 `core.reset()`은 빈 0번지 벡터 테이블에서 SP·PC를 0으로 읽는다. 리셋 뒤 `bootFromFlash()`와 SP를 다시 설정한다.
- 변경 없음: 이벤트 레지스터와 SCR, 대기·lockup, IPSR·모드·PRIMASK·CONTROL 초기화는 이전과 같다.
- 지원하지 않는 것: 벡터 bit 0이 0일 때의 INVSTATE HardFault. PC에는 bit 0을 지운 주소를 두고 그대로 실행한다.
