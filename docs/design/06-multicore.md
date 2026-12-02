# 멀티코어

`RP2040`은 `CortexM0Core` 두 개를 실행한다. 방향과 기각한 대안은 [ADR-0003](../adr/0003-dual-core-execution.md)에 있다. 이 문서는 코어별 상태, 현재 코어, 실행 순서, SIO FIFO, 이벤트, 인터럽트 배선, core1 리셋의 계약을 정한다.

## 코어별 상태와 공유 상태

| 블록                    | 코어별                                                                                            | 공유                                     | 근거            |
| ----------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------- |
| `CortexM0Core`          | 레지스터, `Nvic`(NVIC와 SHPR), SCB(VTOR·SCR), 이벤트 레지스터, WFI·WFE 대기, lockup               | 없음                                     | §2.3, §2.4      |
| PPB                     | SysTick, NVIC·SCB 레지스터 창                                                                     | 없음                                     | `ppb.ts` 주석   |
| SIO                     | `CPUID` 값, FIFO의 수신 쪽·`FIFO_ST`의 `WOF`·`ROE`, 나눗셈기(`DIV_*`), 보간기 `INTERP0`·`INTERP1` | GPIO 출력·OE·입력, spinlock 32개         | §2.3.1          |
| IO_BANK0                | `PROC0_INTE0`~`PROC0_INTS3`과 `PROC1_INTE0`~`PROC1_INTS3`                                         | `INTR`, `DORMANT_WAKE_*`, 핀 CTRL·STATUS | §2.3.2, §2.19.3 |
| SYSCFG                  | `PROC0_NMI_MASK`, `PROC1_NMI_MASK`                                                                | 나머지                                   | §2.3.2          |
| 메모리·그 밖의 주변장치 | 없음                                                                                              | 전부                                     |                 |

- chip dormant(§2.11.3)는 칩 상태다. dormant 동안 두 코어 모두 명령을 실행하지 않는다.
- `RP2040.busFaults`는 하나다. 코어는 자기 명령 전후 값만 비교한다. 두 코어는 명령 중간에 끼어들지 않으므로 다른 코어의 폴트를 자기 폴트로 보지 않는다.

## 현재 코어

코어에 묶인 레지스터(SIO의 코어별 항목, PPB)는 "지금 버스에 접근하는 코어"로 값을 고른다.

- 코어가 명령을 실행하는 동안 현재 코어는 그 코어다. 예외 진입·반환, 명령 시작의 인터럽트 확인을 포함한다.
- 그 밖의 접근은 core0으로 본다. 시계 알람 안의 DMA 전송, 호스트 코드의 `rp2040.readUint32` 같은 호출이 해당한다.
- GDB 메모리 접근(`m`·`M`)은 `Hg`로 고른 스레드의 코어로 본다. 고르지 않았으면 마지막으로 정지한 스레드다. 하드웨어 디버거도 코어마다 따로 접근해 그 코어의 SIO·PPB를 본다.
- 코어 명령이 동기로 부른 호스트 콜백(`uart.onByte`, GPIO 리스너, `onBreak`)은 명령 안이므로 그 코어로 본다. core1이 핀을 바꿔 부른 리스너가 NVIC를 쓰면 core1 NVIC에 들어간다.
- 하드웨어에서 SIO와 PPB는 코어 전용 경로라 DMA가 접근할 수 없다. core0으로 보는 규칙은 호스트 코드가 지금처럼 동작하게 하려는 것이다.
- `CortexM0Core.executeInstruction()`을 테스트가 직접 불러도 현재 코어는 그 코어다. 실행 순서를 정하는 코드만 현재 코어를 바꾸면 이 규칙이 깨진다.

## 실행 순서

1. 실행 대상 코어를 고른다. 실행 대상은 아래 조건을 모두 만족하는 코어다.
   - PSM이 리셋 상태로 잡아 두지 않았다. bootrom을 싣지 않은 칩의 core1은 항상 잡혀 있다.
   - WFI·WFE로 대기 중이 아니다.
   - lockup이 아니다.
   - 디버거가 멈춰 두지 않았다(`scheduler.debugHalted[core.index]`가 false). 바꿀 때는 `scheduler.setDebugHalted(core, halted)`를 쓴다. GDB 서버가 `vCont;c:N`에서 나머지 코어를 멈출 때 쓴다. 칩 리셋으로 풀리지 않는다. `rp2040.step()`·`stepAlone()`도 멈춘 코어는 실행하지 않는다.
2. 실행 대상이 있으면 코어 시각이 가장 이른 코어가 명령 하나를 실행한다. 시각이 같으면 core0이 먼저다.
   - 대기·lockup·리셋에서 막 풀린 코어의 시각은 지금 시계 시각으로 맞춘다. 잠든 동안의 시간을 몰아서 실행하지 않는다.
   - 코어 시각은 명령의 사이클 수 × 그 명령 시작 시점의 clk_sys 주기만큼 늘어난다.
3. 시계를 실행 대상 코어 시각의 최솟값까지 진행한다. 시계 알람은 이 진행 안에서 처리된다.
4. 실행 대상이 없으면 다음 알람까지 시계를 진행한다. 알람이 없으면 실행 루프를 끝내고 `setTimeout`으로 양보한다. `CoreScheduler.executeNext()`가 이 처리를 한다.
   - 실제 시간 맞춤(`Simulator.realtime`)은 `executeNext(clock, untilNanos)`로 상한을 준다. 다음 알람이 상한보다 뒤거나 알람이 없으면 상한까지만 진행한다. 상한에 이미 닿았으면 진행하지 않고 0을 돌려준다.
5. chip dormant면 시계도 진행하지 않고 루프를 끝낸다. 지금과 같다.

- 단일 코어와 같은 결과: core1이 실행 대상이 아닌 동안 시계 진행은 지금과 같다. 명령마다 `cycles × clk_sys 주기`만큼 진행한다. 기존 타이밍 테스트의 기대값은 바뀌지 않는다.
- 다른 코어의 동작(SEV, FIFO 쓰기, IRQ)이 대기를 푸는 시점은 그 동작을 실행한 코어의 시각이다.
- `rp2040.step(core = rp2040.core)`는 `core`가 명령 하나를 실행할 때까지 2번 단계를 반복한다. 그 사이 다른 코어의 차례가 오면 그 코어도 실행한다. 시계는 지금처럼 진행하지 않는다.
  - 이유: GDB 서버의 단일 단계 실행과 `pnpm start:gdbdiff`가 `step()` 한 번에 고른 코어의 PC가 한 명령 진행한다고 가정한다.
  - `core`가 실행 대상이 아닐 때(WFE·WFI·lockup)는 그 코어의 `executeInstruction()`을 한 번 부른다. 리셋으로 잡혀 있는 core1은 실행하지 않는다.
  - 그 사이 다른 코어가 `core`를 재우거나 잡으면(PSM `FRCE_OFF.PROC1`) 반복을 끝낸다.
- `rp2040.stepAlone(core)`는 `core`만 명령 하나를 실행하고 그 코어 시각만 늘린다. 다른 코어는 멈춰 있다가 다음 실행에서 따라잡는다. GDB가 한 스레드만 단계 실행할 때 쓴다.
- 실행 순서는 `CoreScheduler`가 맡는다.
  - `executeNext(clock)`이 1~3번 단계와 4·5번 단계를 한 걸음으로 묶는다. `Simulator.execute()`가 이 걸음을 되풀이한다. 시계를 진행하는 것은 `executeNext`뿐이다.
  - `rp2040.step()`·`stepAlone()`은 같은 클래스의 `step()`·`stepAlone()`에 위임한다. 2번 단계만 실행하고 시계는 진행하지 않는다.
  - 코어 시각은 `CoreScheduler.aheadNanos[core.index]`다. 코어 리셋(PSM의 core1 리셋 포함)이 `resetCoreTime()`으로 0으로 돌린다. 코어 리셋은 `scheduler.debugHalted`를 바꾸지 않는다.
  - `executeNext`는 소비한 예산을 돌려준다. 명령 하나는 1이고, 알람까지 건너뛴 시간은 그 시간에 실행했을 명령 수를 더한다. 0이면 chip dormant이거나, 실행 대상도 알람도 없거나, 실행 대상 없이 `untilNanos`에 닿았다는 뜻이고, `Simulator`는 루프를 끝내고 호스트에 양보한다. `Simulator.execute()`의 상한(1,000,000)은 이 예산에 적용한다.
  - 실행 순서 코드는 현재 코어(`rp2040.currentCore`)를 바꾸지 않는다.

## SIO FIFO

| 항목      | core0이 접근할 때                  | core1이 접근할 때                  |
| --------- | ---------------------------------- | ---------------------------------- |
| `FIFO_WR` | core0→core1 FIFO에 넣는다          | core1→core0 FIFO에 넣는다          |
| `FIFO_RD` | core1→core0 FIFO에서 꺼낸다        | core0→core1 FIFO에서 꺼낸다        |
| `FIFO_ST` | 위 두 FIFO의 상태와 core0의 플래그 | 위 두 FIFO의 상태와 core1의 플래그 |

- 각 FIFO는 32비트 8칸이다(§2.3.1.4).
- `FIFO_ST` 비트(표 37): `VLD`(0) 수신 FIFO가 비어 있지 않다. `RDY`(1) 송신 FIFO가 가득 차지 않았다. `WOF`(2) 가득 찬 송신 FIFO에 쓴 적이 있다. `ROE`(3) 빈 수신 FIFO를 읽은 적이 있다.
- 가득 찬 FIFO 쓰기와 빈 FIFO 읽기는 FIFO 내용과 수준을 바꾸지 않는다. 그 코어의 `WOF`·`ROE`만 세운다.
- `FIFO_ST`에 어떤 값을 쓰든 그 코어의 `WOF`·`ROE`를 지운다. §2.3.1.4 본문을 따른다.
- IRQ 15(`SIO_IRQ_PROC0`)는 core0 `FIFO_ST`의 `VLD | WOF | ROE`다. IRQ 16(`SIO_IRQ_PROC1`)은 core1 쪽 같은 값이다. 레벨 신호라 세 비트가 모두 0이면 라인이 내려간다.
- 칩 리셋은 두 FIFO를 비우고 플래그를 지운다. PSM의 core1 리셋은 FIFO를 바꾸지 않는다. PSM에서 SIO는 core1과 다른 블록이다(`FRCE_OFF` 비트 14).
- `FIFO_*` 8·16비트 접근은 지금 SIO 창의 정책을 따른다. [버스](02-bus.md)에 있다.

## 이벤트

- SEV는 다른 코어의 이벤트 레지스터를 세운다. 그 코어가 WFE로 잠들어 있으면 깨어난다(§2.3.3, §2.4.2.8.2).
- SEV는 실행한 코어 자신의 이벤트 레지스터를 바꾸지 않는다. §2.4.2.8.2의 WFE 깨우기 사건 목록은 "다른 프로세서의 SEV"만 든다.
- SEVONPEND로 pending이 된 IRQ가 WFE를 깨우는 동작은 지금 코어 구현을 그대로 쓴다. bootrom의 `wait_for_vector`는 이 경로와 SEV로 깨어난다.

## 인터럽트 배선

- 주변장치 IRQ는 두 코어의 NVIC에 같은 라인으로 들어간다(§2.3.2). 각 NVIC의 enable·우선순위·pending은 따로다.
- IRQ 15·16도 두 NVIC에 모두 들어간다. §2.3.1.4는 core0이 보통 15를, core1이 16을 쓴다고 적고 반대로 써도 된다고 적는다.
- IO_BANK0(IRQ 13)은 코어별 신호다. core0 NVIC는 `PROC0_INTS` 중 하나라도 켜지면, core1 NVIC는 `PROC1_INTS` 중 하나라도 켜지면 라인이 올라간다.
- IO_QSPI(IRQ 14)는 지금 모델에서 아무도 올리지 않는다. 이 작업에서 바꾸지 않는다.
- NMI: core0은 `PROC0_NMI_MASK`, core1은 `PROC1_NMI_MASK`가 고른 IRQ를 NMI로 받는다. NMI 신호는 (그 코어의 IRQ 라인 & 마스크)의 OR이고, 신호가 올라갈 때 NMI가 pending이 된다(표 128 NMIPENDSET). 코어 리셋 뒤에도 신호가 high면 바로 pending이다(§2.3.2 주의).

## PSM과 core1 리셋

- `FRCE_OFF`의 `PROC1`(비트 16)이 1이면 core1은 리셋 상태로 잡혀 있다. 명령을 실행하지 않는다. `DONE`의 `PROC1`은 0이다.
- `PROC1`이 1에서 0으로 바뀌면 core1을 리셋한다. core1은 bootrom 리셋 벡터에서 다시 시작한다. pico-sdk `multicore_reset_core1`이 이 순서를 쓴다.
- `FRCE_OFF`의 `PROC0`(비트 15)은 값만 저장한다. core0 전원 차단은 [ADR-0003](../adr/0003-dual-core-execution.md)의 범위 밖이다.
- 칩 리셋(`rp2040.reset()`)은 두 코어를 리셋한다. watchdog 리셋도 지금처럼 `rp2040.reset()`을 쓴다.
- `bootFromFlash()`는 core0만 부트 2단계로 보낸다. core1은 bootrom에서 시작한다.
- bootrom을 싣지 않은 칩(`loadBootrom()`을 부르지 않은 `RP2040`)의 core1은 PSM과 관계없이 잡혀 있다. 테스트가 가짜 bootrom을 싣고 core1을 끄려면 `FRCE_OFF`에 `PROC1`을 쓴다.

## 공개 API

- `rp2040.cores`: `[core0, core1]`.
- `rp2040.core`: `rp2040.cores[0]`. 지금 의미를 유지한다.
- `rp2040.sio`: 객체 하나다. 코어별 레지스터는 현재 코어로 고른다.
- `rp2040.ppb`: core0의 PPB다.
- `onBreak(code)`: 어느 코어의 BKPT든 부른다. GDB 서버가 붙어 있는 동안은 `DebugControl`이 이 함수를 대신하고 BKPT를 실행한 코어의 PC만 되돌린다(`10-debug.md`). core0의 PC를 core1의 `breakRewind`로 되돌리면 안 된다.
- GDB 서버는 코어를 스레드로 보인다. core0이 스레드 1, core1이 스레드 2다. OpenOCD의 RP2040 설정과 같은 번호다.
  - core1이 리셋으로 잡혀 있어도 스레드 목록(`qfThreadInfo`)에는 두 스레드가 다 있다.
  - BKPT 정지는 `T05thread:N;`으로 BKPT를 실행한 코어를 알린다. `?`와 `qC`는 마지막으로 정지한 스레드를 알린다. Ctrl-C 정지는 `T02thread:N;`으로 마지막으로 정지한 스레드를 알린다. 그 스레드가 `vCont;c:N`으로 멈춰 둔 스레드면 실행 중이던 스레드를 알린다. 스레드 번호가 없으면 GDB가 스레드 1로 가정해 서버와 어긋난다.
  - `Hg`가 레지스터 읽기·쓰기(`g`·`p`·`P`)와 메모리 접근의 코어를 고른다. `Hg0`·`Hg-1`은 마지막으로 정지한 스레드다. 정지를 알릴 때마다 `Hg` 선택도 정지한 스레드로 바꾼다. all-stop 모드의 GDB는 `thread:N` 정지 응답을 받으면 서버의 현재 스레드가 N이 됐다고 보고 `Hg`를 다시 보내지 않기 때문이다(gdb `remote.c`의 `record_currthread`). `Hc`는 `c`·`s` 패킷의 대상을 고른다. `Hc N` 뒤의 `c`는 스레드 N만 실행하고 `s`는 스레드 N만 단계 실행한다. `Hc-1`·`Hc0` 뒤의 `c`는 모든 스레드를 실행하고, `s`는 마지막으로 정지한 스레드를 단계 실행하며 다른 코어도 함께 진행한다. vCont를 쓰지 않는 GDB가 이 경로를 쓴다(gdb `remote.c`의 `remote_resume_with_hc`).
  - `vCont;s:N;c`는 스레드 N을 `debug.step(core, false)`(`rp2040.step(core)`)로 한 명령 진행한다. 다른 코어도 실행 순서대로 함께 진행한다. 스레드 없는 `vCont;s`는 마지막으로 정지한 스레드를 같은 방식으로 진행한다.
  - 나머지 스레드의 계속은 스레드를 적지 않은 `c`이거나 단계 실행 대상이 아닌 스레드를 적은 `c:M`이다. LLDB는 `vCont;c:2;s:1`처럼 계속할 스레드를 적는다.
  - `vCont;s:N`처럼 나머지 스레드의 계속이 없으면 `rp2040.stepAlone(core)`로 그 코어만 진행하고 다른 코어는 멈춰 둔다(`debug.step(core, true)`). GDB는 중단점을 건너뛸 때 이 형식을 보낸다. 그 사이 다른 스레드의 정지를 받으면 GDB가 내부 오류를 낸다(gdb `infrun.c`의 `finish_step_over`).
  - 신호를 실은 `S`·`C` 액션은 신호를 무시하고 `s`·`c`로 처리한다.
  - `c` 패킷은 바로 답하지 않고 두 코어를 실행한다. 응답은 정지할 때의 정지 응답이다. `c addr`는 마지막으로 정지한 스레드의 PC를 `addr`로 바꾼다.
  - `vCont;c:N`처럼 계속할 스레드를 적으면 적은 스레드만 실행하고 나머지 코어는 `debug.setHalted()`(`scheduler.debugHalted`)로 멈춰 둔다. GDB `scheduler-locking on`의 continue가 이 형식이다. 스레드를 적지 않은 `c`와 `c:-1`·`c:0`은 모든 스레드다. 없는 스레드면 `E01`로 답하고 실행하지 않는다.
  - 멈춰 둔 코어는 디버그 모드로 본다. watchdog은 `CTRL.PAUSE_DBG0`·`PAUSE_DBG1`(리셋값 1)에 따라 그동안 카운터를 멈춘다(데이터시트 §4.7.6). 두 소비자의 판정은 `scheduler.debugPaused(pause0, pause1)`가 한다. TIMER도 `DBGPAUSE`(리셋값 0x6, DBG0·DBG1 모두 1, 비트 0은 예약)에 따라 카운터와 알람을 멈춘다(§4.6.5). 그래서 기본값에서는 `vCont;c:2`로 core1만 실행하는 동안 TIMER가 멈춰, core1의 `sleep_ms` 같은 TIMER 대기가 끝나지 않는다. 실물과 같은 동작이다. `PAUSE` 레지스터는 펌웨어가 쓴 값만 보인다.
  - 멈춤 표시는 다음 계속 실행(`c`, `vCont;c`)이 새로 정하고, 단계 실행(`vCont;s`)과 마지막 연결 해제가 모두 푼다.
  - 단계 실행 중의 BKPT는 단계 응답 하나로만 알린다. 따로 알리면 GDB가 정지 응답을 두 번 받는다. BKPT를 실행한 코어가 단계 대상이 아니면 단계 응답 대신 그 스레드의 정지(`T05thread:N;`)로 알린다.
- `rp2040.setInterrupt(irq, value)`: 두 코어에 전달한다. IRQ 13은 이 경로를 쓰지 않고 IO_BANK0이 코어별로 정한다.

## 가정

- `FIFO_RD`로 빈 FIFO를 읽으면 0을 돌려준다. 표 39는 리셋값을 undef로 적고, §2.3.1.4는 읽기가 무시된다고만 적는다.
- SIO 나눗셈기가 코어의 `cycles`에 더하는 8사이클은 현재 코어에 더한다. 시계 진행에 반영하지 않는 지금 동작은 바꾸지 않는다.

## 검증

### 단위 테스트

- FIFO: 8칸 수준, `VLD`·`RDY`, 9번째 쓰기의 `WOF`와 내용 보존, 빈 읽기의 `ROE`, `FIFO_ST` 쓰기의 플래그 지우기, 양방향.
- IRQ 15·16 레벨이 `VLD | WOF | ROE`를 따르고 두 NVIC에 모두 보인다.
- `CPUID`가 core0에서 0, core1에서 1이다.
- 나눗셈기·보간기가 코어마다 독립이다. spinlock은 두 코어가 공유한다.
- SEV가 다른 코어의 WFE를 깨우고 자기 이벤트 레지스터는 세우지 않는다.
- PSM `FRCE_OFF.PROC1`이 core1을 잡아 두고, 풀면 bootrom 리셋 벡터에서 시작한다.
- IO_BANK0 `PROC1_*` 레지스터와 IRQ 13의 코어별 라인. SYSCFG `PROC1_NMI_MASK`.
- 실행 순서: 시각이 이른 코어 먼저, 같으면 core0 먼저, 깨어난 코어의 시각 맞추기, core1이 잡혀 있을 때 시계 진행이 단일 코어와 같음.
- bootrom을 싣지 않으면 core1이 명령을 실행하지 않는다.

### 통합 테스트

- `pnpm test:bootrom-boot`: 리셋 뒤 core1이 bootrom `wait_for_vector`에서 WFE로 잠드는지 확인을 더한다.
- `pnpm test:multicore`(새 데모 테스트): pico-sdk `pico_multicore`로 빌드한 검사 펌웨어를 실행하고 UART0 출력으로 판정한다. 검사 항목은 아래와 같다.
  - `multicore_launch_core1`로 기동하고 core1에서 `get_core_num()`이 1이다.
  - FIFO 양방향 왕복.
  - core1의 `SIO_IRQ_PROC1` 처리기가 FIFO 데이터를 받는다.
  - `multicore_lockout_start_blocking`·`multicore_lockout_end_blocking`. flash에 쓰는 펌웨어(PicoMite, GP2040-CE)가 쓰는 경로다.
  - 두 코어가 spinlock으로 보호한 공유 카운터를 함께 올리고 합이 맞는다.
  - 두 코어가 동시에 하드웨어 나눗셈을 하고 결과가 맞는다.
  - `multicore_reset_core1` 뒤 다른 진입점으로 다시 띄운다.
  - core1이 타이머 알람 IRQ를 처리한다.
- 검사 펌웨어 소스(C 파일과 `CMakeLists.txt`)는 `apps/demo/test/multicore/`에, 테스트 스크립트는 `apps/demo/test/multicore-test.ts`에 둔다.
- 빌드한 UF2는 커밋하지 않는다. 저장소는 `*.uf2`를 Git에서 제외한다([테스트 지침](../agents/testing.md)).
- CI는 새 워크플로 `.github/workflows/ci-multicore.yml`에서 pico-sdk로 검사 펌웨어를 빌드하고 `pnpm test:multicore`를 실행한다. 도구 모음 설치는 `ci-pico-sdk.yml`과 같은 방식(Arm GNU 14.2.rel1 tarball과 SHA-256 확인)을 쓴다.
- 로컬 재현 절차는 테스트 지침에 추가한다. 같은 Arm tarball과 pico-sdk를 저장소 밖에 받아 빌드한다.

### 수동 실행

- PicoMite: USB CDC 콘솔에서 `PRINT 6*7`에 `42`로 응답한다.
- debugprobe: USB 열거가 끝나고 CDC가 연결된다.
- 두 펌웨어가 멀티코어와 무관한 문제로 위 동작에 못 미치면 원인을 호환성 문서에 기록하고 이슈를 연다. 판정 기준은 ADR-0003의 "완료 기준"에 있다.
- GP2040-CE, PicoBB: 결과를 [외부 펌웨어 호환성](../firmware-compatibility.md)에 기록한다.

### 성능

- `pnpm test:mcujs`의 실행 시간을 변경 전후 같은 기계에서 비교한다. core1은 이 펌웨어에서 bootrom에 잠들어 있다. 10% 넘게 느려지면 실행 순서 코드를 고친다.

## 같이 고칠 문서

- `GLOSSARY.md`: "코어"와 "SIO" 항목. 지금은 코어를 하나만 만들고 FIFO가 없다고 적는다.
- `docs/rp2040-hardware-audit.md`: core1·FIFO 미구현 항목.
- `docs/firmware-compatibility.md`: "core1이 필요한 펌웨어" 절과 표.
- `DESIGN.md`: 이 문서와 ADR-0003 색인.
- `packages/rp2040js/README.md`: `rp2040.cores`.
- `docs/agents/testing.md`: 검사 펌웨어 로컬 빌드·실행 절차.
- `AGENTS.md`: 명령 표에 `pnpm test:multicore`.
- `.changeset/`: minor.

## 구현자 재량

- 현재 코어를 전달하는 방법. `RP2040`의 필드, 코어별 버스 창 등.
- 코어별 PPB를 인스턴스 둘로 둘지, 현재 코어로 상태를 고를지. core1 PPB를 공개할지.
- 코어 시각의 단위와 실행 루프의 구조. `Simulator.execute()`가 한 번에 실행하는 상한(지금 100만 반복)의 의미.
- FIFO 자료구조. `utils/fifo.ts`를 쓸 수 있다.
- 검사 펌웨어의 출력 형식, pico-sdk 판, 데모 테스트 스크립트의 모양.
