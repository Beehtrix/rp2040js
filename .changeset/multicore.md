---
'@cp949/rp2040js': minor
---

core1과 SIO 코어 간 FIFO를 구현한다. pico_multicore로 core1을 띄우는 펌웨어가 실행된다.

- `RP2040.cores`(`[core0, core1]`), `RP2040.currentCore`, `RP2040.core1Held`를 더한다. `RP2040.core`는 계속 core0이다.
- core1은 bootrom을 실었을 때 bootrom의 기동 절차로 시작한다. bootrom이 없거나 PSM `FRCE_OFF.PROC1`이 켜져 있으면 실행하지 않는다. `FRCE_OFF.PROC1`을 풀면 core1을 리셋한다.
- `Simulator.execute()`와 `RP2040.step()`은 두 코어를 명령 하나씩 번갈아 실행한다. core1이 잠들어 있거나 꺼져 있으면 시간 진행은 이전과 같다.
- SIO: `CPUID`는 현재 코어 번호를 돌려준다. `FIFO_ST`·`FIFO_WR`·`FIFO_RD`와 `SIO_IRQ_PROC0`·`SIO_IRQ_PROC1`을 구현한다. 나눗셈기와 보간기는 코어마다 따로 둔다.
- 코어마다 NVIC·SysTick(PPB)을 따로 둔다. `RP2040.ppb`는 core0 것이다. `SEV`는 다른 코어의 이벤트 레지스터를 세운다.
- IO_BANK0 `PROC1_INTE`·`PROC1_INTF`·`PROC1_INTS`가 core1의 IO_IRQ_BANK0 라인을 정한다. SYSCFG `PROC0_NMI_MASK`·`PROC1_NMI_MASK`가 고른 IRQ가 각 코어의 NMI가 된다. 전에는 값만 저장했다.
- 동작 변경: bootrom을 실은 칩에서 core1이 bootrom 코드를 실행한다. 가짜 bootrom을 싣고 `step()`·`execute()`를 쓰는 테스트는 core1을 PSM `FRCE_OFF.PROC1`로 꺼야 이전과 같다.
- GDB 서버: 단계 실행(`vCont;s`) 중에 `BKPT`를 실행하면 정지 응답을 두 번 보내던 문제를 고친다. 이제 단계 응답 하나만 보낸다.
- GDB 서버: 코어를 스레드로 보인다. core0이 스레드 1, core1이 스레드 2다. `qfThreadInfo`·`qC`·`Hg`·`T`와 `vCont;s:N`을 처리한다. 정지 응답이 `S05`·`S02` 대신 `T05thread:N;`·`T02thread:N;`이다. core1이 실행하는 코드의 중단점도 건너뛰어 계속 실행할 수 있다.
- `RP2040.step(core)`가 단계 실행할 코어를 받는다. 기본값은 core0이다. `RP2040.stepAlone(core)`는 다른 코어를 멈춰 둔 채 `core`만 명령 하나를 실행한다.
