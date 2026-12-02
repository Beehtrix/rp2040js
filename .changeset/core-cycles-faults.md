---
'@cp949/rp2040js': patch
---

코어의 사이클 비용과 폴트를 데이터시트와 Cortex-M0+ 규칙에 맞춘다.

- 동작 변경: `PUSH {…, LR}`은 1+N, `POP {…, PC}`는 3+N 사이클이다(표 82 주석 c, N에 LR·PC 포함). `push {lr}`는 2, `pop {pc}`는 4, `pop {r4, pc}`는 5가 되어 이전보다 1~2사이클 늘었다.
- 동작 변경: 예외 진입 걸음의 사이클에 15를 더한다(§2.4.3.6.1). IRQ·NMI·SysTick·PendSV·SVCall·HardFault와 WFI·WFE에서 깨어난 진입이 모두 같다. 인터럽트가 잦은 펌웨어는 시간이 더 걸린다. 예외 반환 비용은 더하지 않는다.
- 동작 변경: 코어의 비정렬 32비트 접근이 버스에 접근하지 않고 폴트로 센다. 폴트 난 STR·STMIA는 내림 정렬한 워드를 바꾸지 않고, 폴트 난 LDR·LDRH·LDRSH는 Rt를 바꾸지 않는다. 버스를 직접 부르는 DMA·GDB는 이전과 같이 내림 정렬한 워드를 읽는다.
- 동작 변경: 코어의 비정렬 32비트 접근은 버스의 `not 32 bit aligned` 오류 로그를 남기지 않는다. 그래서 기본 로거(`ConsoleLogger`의 `throwOnError`)에서도 예외를 던지지 않고 펌웨어가 HardFault로 진입한다. HardFault 진입은 경고 로그를 남긴다.
- 동작 변경: 실행 우선순위(PRIMASK 포함)가 SVCall 우선순위보다 높거나 같을 때 SVC가 pending 대신 HardFault로 올라간다. HardFault·NMI 처리기 안은 lockup이다. ReturnAddress는 SVC 명령이다. PRIMASK를 켠 채 SVC를 쓰는 펌웨어가 영향을 받는다.
- 가정: 비정렬 폴트의 읽기·쓰기 안 함, SVC 승격 규칙, 진입 15사이클의 고정값 사용은 데이터시트에 없다. 최악 지연 15사이클(§2.4.3.6.1)과 비정렬 HardFault(표 110)는 데이터시트에 있고 ARM 공개 자료도 같다.
- 한계: SIO 나눗셈기 8사이클은 시계에 반영하지 않는다. 예외 반환 비용, tail-chaining, 폴트 난 LDM·STM·PUSH·POP의 부수 효과는 모델링하지 않는다.
