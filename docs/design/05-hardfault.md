# HardFault와 lockup

`CortexM0Core`(`packages/rp2040js/src/cortex-m0-core.ts`)는 정의되지 않은 명령과 버스 폴트 접근에서 HardFault(예외 번호 3, 우선순위 -1)로 진입한다. M0+에는 BusFault·UsageFault가 없어 모든 폴트가 HardFault다. HardFault는 PRIMASK로 막을 수 없다.

## 진입 조건

| 원인                                         | 판단                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| 정의되지 않은 16·32비트 인코딩               | `executeInstruction()`의 마지막 `else`. ARMv6-M 명령 인코딩 표에 없는 모든 인코딩이다. |
| UDF(T1 `0xdexx`, T2 `UDF.W`)                 | 정의되지 않은 명령과 같은 경로다. `onBreak`를 부르지 않는다.                           |
| 코어 명령이 낸 버스 폴트 접근                | 명령 시작과 끝의 `RP2040.busFaults`가 다르면 그 명령이 낸 폴트다.                      |
| LDRH·LDRSH·STRH의 홀수 주소 접근             | 코어가 접근하지 않고 `busFaults`를 올린다. ARMv6-M은 비정렬 접근이 항상 폴트다.        |
| 예외 진입 중 벡터 읽기·스택 프레임 쓰기 폴트 | `exceptionEntry()`가 같은 카운터를 본다. 승격 규칙은 아래 lockup 절에 있다.            |

- 할당되지 않은 힌트(`0xbfX0`)는 NOP이다. 하위 4비트가 0이 아닌 `0xbfXY`는 IT(ARMv7-M)라 정의되지 않았다.
- `BKPT`는 HardFault가 아니다. `RP2040.onBreak`를 부른다. gdb 서버와 `Simulator`가 이 훅을 쓴다.
- 버스 폴트 접근은 [버스](02-bus.md)가 센다. 미매핑 주소 읽기·쓰기, 32비트 비정렬 접근, XIP 미러 쓰기(XIP_CTRL `CTRL.ERR_BADWRITE`가 1일 때)가 해당한다. 하드웨어에 있지만 모델이 없는 XIP 캐시 SRAM·XIP_AUX 창은 폴트가 아니다.
- 16비트 비정렬 폴트는 버스가 아니라 코어의 LDRH·LDRSH·STRH가 판단한다. 버스의 16비트 접근은 명령 페치·DMA·GDB도 지나므로 바꾸지 않는다.
- DMA·GDB·테스트가 `rp2040.readUint32` 같은 메서드로 낸 폴트 접근도 `busFaults`를 올리지만 코어는 자기 명령 전후만 비교하므로 폴트를 내지 않는다. DMA 전송은 시계 알람에서 실행되어 명령 중간에 끼지 않는다.

## 스택 프레임

- `exceptionEntry(3)`을 그대로 쓴다. 프레임 구조는 다른 예외와 같다.
- ReturnAddress는 폴트를 낸 명령 주소다(precise fault). 스택에 쌓기 전에 PC를 그 주소로 되돌린다.
- 폴트를 낸 명령이 이미 바꾼 레지스터와 메모리는 되돌리지 않는다(가정). 하드웨어에서 롤백 범위를 정하는 근거는 데이터시트에 없다.
- 예외 진입은 벡터를 먼저 읽고 스택 프레임을 쓴다. 벡터 읽기가 폴트를 내면 상태를 바꾸지 않은 채 승격하거나 lockup한다.
- 스택 프레임 쓰기가 폴트를 내면 SP는 이미 줄어 있다. 그 아래에 HardFault 프레임을 다시 쌓는다. 같은 SP라 또 폴트가 나면 lockup이다.

## lockup

- 조건: HardFault(IPSR 3)나 NMI(IPSR 2)를 처리하는 중에 fault가 나거나, HardFault 진입 자체가 폴트를 낸다.
- 조건: HardFault·NMI 처리 중 시작한 예외 진입(HardFault를 선점한 NMI)의 벡터 읽기·스택 쓰기가 폴트를 낸다. HardFault로 다시 들어가지 않는다. 데이터시트 §2.4.3.6.1은 "Exceptions on stacking from HardFault to NMI lockup at NMI priority."라고 쓴다.
- 그 밖의 예외 진입에서 난 폴트는 HardFault로 승격한다.
- 상태: `core.lockedUp`이 켜지고 `Lockup:` 오류 로그를 남긴다. PC는 폴트 명령 주소에 둔다.
- 동작: `executeInstruction()`은 1사이클만 쓰고 아무것도 실행하지 않는다. 명령 시작의 예외 진입이 lockup으로 끝난 step도 명령을 실행하지 않는다. 인터럽트·NMI를 받지 않는다. `Simulator`는 WFI처럼 다음 알람까지 시계를 진행하므로 타이머·주변장치는 계속 돈다. 알람이 없으면 시계를 진행하지 않고 `setTimeout`으로 기다린다.
- 해제: `core.reset()`만 푼다. `rp2040.reset()`도 이 메서드를 부른다. 워치독 만료는 `onWatchdogTrigger` 훅을 부르고, 기본 훅이 `rp2040.reset()`이라 lockup도 풀린다.
- `core.reset()`은 IPSR, 스레드 모드, PRIMASK, CONTROL도 리셋 값으로 돌린다. HardFault 처리 중 값이 남으면 리셋 뒤 첫 fault가 바로 lockup이 된다.
- `core.reset()`은 VTOR을 0으로 돌린 뒤 0번지 벡터 테이블에서 SP·PC를 읽는다. NVIC enable·우선순위, SHPR2·SHPR3, ICSR·`ISPR`로 세운 pending, SVCall pending도 지우고 SysTick을 리셋한다. 주변장치가 high로 유지하는 IRQ 라인은 다시 pending이 된다. LR은 0xffffffff로 둔다(ARMv6-M B1.5.5).
- 예외 진입은 벡터의 bit 0(Thumb 비트)을 지운 주소를 PC에 둔다(B1.5.6).
- 가정: NMI 처리 중 fault를 lockup으로 본다. 이 저장소의 데이터시트 발췌에는 근거 절이 없다. ARMv6-M은 우선순위 -2 이하 처리 중 fault를 lockup으로 둔다.
- 가정: lockup 상태의 NMI 동작은 데이터시트에 없어 받지 않는다.

## 펌웨어의 HardFault 핸들러

- pico-sdk의 기본 `isr_hardfault`는 `bkpt #0`이다. `Simulator`는 `onBreak`에서 멈추므로 HardFault에 들어간 pico-sdk 펌웨어는 그 자리에서 멈춘다.
