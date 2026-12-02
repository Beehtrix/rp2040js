---
'@cp949/rp2040js': patch
---

`MSR`이 PSR 계열 특수 레지스터에 APSR 플래그만 쓴다(이슈 #43 리뷰, ARMv6-M `MSR`).

- 수정: `MSR IPSR`·`MSR XPSR`이 IPSR을 바꾸지 않는다. 이전에는 쓴 값의 하위 6비트를 IPSR에 넣었다. 처리기 반환이 끝낼 예외와 NVIC의 처리 중 IRQ 기록이 어긋날 수 있었다.
- 수정: `MSR IAPSR`·`MSR EAPSR`이 APSR 플래그(N·Z·C·V)를 쓴다. 이전에는 쓰지 않고 경고만 남겼다.
- 변경 없음: `MSR EPSR`·`MSR IEPSR`은 아무것도 쓰지 않는다. GDB의 xPSR 쓰기는 이전처럼 IPSR도 바꾼다.
- 가정: SYSm 0~3은 APSR 플래그만 쓰고 IPSR·EPSR 쓰기는 무시한다. ARM 원문은 확인하지 않았고 ARMv6-M `MSR` 동작의 해석이다.
