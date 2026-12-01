# HardFault와 lockup

`CortexM0Core`(`packages/rp2040js/src/cortex-m0-core.ts`)는 정의되지 않은 명령과 버스 폴트 접근에서 HardFault(예외 번호 3, 우선순위 -1)로 진입한다. M0+에는 BusFault·UsageFault가 없어 모든 폴트가 HardFault다. HardFault는 PRIMASK로 막을 수 없다.

## 진입 조건

| 원인                                         | 판단                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| 정의되지 않은 16·32비트 인코딩               | `executeInstruction()`의 마지막 `else`. ARMv6-M 명령 인코딩 표에 없는 모든 인코딩이다. |
| UDF(T1 `0xdexx`, T2 `UDF.W`)                 | 정의되지 않은 명령과 같은 경로다. `onBreak`를 부르지 않는다.                           |
| 코어 명령이 낸 버스 폴트 접근                | 명령 시작과 끝의 `RP2040.busFaults`가 다르면 그 명령이 낸 폴트다.                      |
| 예외 진입 중 벡터 읽기·스택 프레임 쓰기 폴트 | `exceptionEntry()`가 같은 카운터를 본다. HardFault 진입이 아니면 HardFault로 승격한다. |

- 할당되지 않은 힌트(`0xbfX0`)는 NOP이다. 하위 4비트가 0이 아닌 `0xbfXY`는 IT(ARMv7-M)라 정의되지 않았다.
- `BKPT`는 HardFault가 아니다. `RP2040.onBreak`를 부른다. gdb 서버와 `Simulator`가 이 훅을 쓴다.
- 버스 폴트 접근은 [버스](02-bus.md)가 센다. 미매핑 주소 읽기·쓰기, 32비트 비정렬 접근, XIP 미러 쓰기가 해당한다. 하드웨어에 있는 XIP 컨트롤러 창은 폴트가 아니다.
- DMA·GDB·테스트가 `rp2040.readUint32` 같은 메서드로 낸 폴트 접근도 `busFaults`를 올리지만 코어는 자기 명령 전후만 비교하므로 폴트를 내지 않는다. DMA 전송은 시계 알람에서 실행되어 명령 중간에 끼지 않는다.

## 스택 프레임

- `exceptionEntry(3)`을 그대로 쓴다. 프레임 구조는 다른 예외와 같다.
- ReturnAddress는 폴트를 낸 명령 주소다(precise fault). 스택에 쌓기 전에 PC를 그 주소로 되돌린다.
- 폴트를 낸 명령이 이미 바꾼 레지스터와 메모리는 되돌리지 않는다(가정). 하드웨어에서 롤백 범위를 정하는 근거는 데이터시트에 없다.
- 예외 진입은 벡터를 먼저 읽고 스택 프레임을 쓴다. 벡터 읽기가 폴트를 내면 상태를 바꾸지 않은 채 승격하거나 lockup한다.
- 스택 프레임 쓰기가 폴트를 내면 SP는 이미 줄어 있다. 그 아래에 HardFault 프레임을 다시 쌓는다. 같은 SP라 또 폴트가 나면 lockup이다.

## lockup

- 조건: HardFault(IPSR 3)나 NMI(IPSR 2)를 처리하는 중에 fault가 나거나, HardFault 진입 자체가 폴트를 낸다.
- 상태: `core.lockedUp`이 켜지고 `Lockup:` 오류 로그를 남긴다. PC는 폴트 명령 주소에 둔다.
- 동작: `executeInstruction()`은 1사이클만 쓰고 아무것도 실행하지 않는다. 인터럽트·NMI를 받지 않는다. `Simulator`는 WFI처럼 다음 알람까지 시계를 진행하므로 타이머·주변장치는 계속 돈다.
- 해제: `core.reset()`만 푼다(워치독 리셋 경로 포함).
- 가정: NMI 처리 중 fault를 lockup으로 본다. 이 저장소의 데이터시트 발췌에는 근거 절이 없다. ARMv6-M은 우선순위 -2 이하 처리 중 fault를 lockup으로 둔다.
- 가정: lockup 상태의 NMI 동작은 데이터시트에 없어 받지 않는다.

## 기존 코드와의 차이

- 이전에는 정의되지 않은 명령이 경고만 남기고 다음 명령으로 넘어갔다. UDF는 `onBreak`를 불렀다.
- 이제 펌웨어가 실제로 정의되지 않은 명령을 실행하면 HardFault 핸들러로 간다. pico-sdk의 기본 `isr_hardfault`는 `bkpt #0`이라 `Simulator`가 멈춘다.
