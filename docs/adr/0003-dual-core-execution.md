# ADR-0003. 두 번째 코어와 bootrom 기반 core1 기동

RP2040에는 Cortex-M0+ 코어가 둘 있다. rp2040js는 두 코어를 모두 `CortexM0Core`로 만들고, core1도 리셋부터 bootrom을 실행한다. core1 기동 절차는 bootrom의 `wait_for_vector`가 SIO FIFO로 처리한다. 두 코어는 명령 단위로 번갈아 실행한다. 구조와 계약은 [멀티코어](../design/06-multicore.md)에 있다.

## 목적

- core1을 띄우는 펌웨어가 기동 단계를 넘어가게 한다. 대상은 [외부 펌웨어 호환성](../firmware-compatibility.md)의 "core1이 필요한 펌웨어" 절에 있는 GP2040-CE, PicoBB, debugprobe, PicoMite다.
- 이 펌웨어들은 core1 기동 응답을 기다리며 SIO `FIFO_ST`·`FIFO_RD`를 계속 읽는다. FIFO와 core1이 없으면 응답이 오지 않는다.

## 완료 기준

- pico-sdk `pico_multicore`로 빌드한 검사 펌웨어가 통합 테스트를 통과한다. 검사 항목은 [멀티코어](../design/06-multicore.md)의 "검증" 절에 있다.
- PicoMite와 debugprobe가 core1 기동 단계를 넘어간다. 목표 동작은 PicoMite가 USB CDC 콘솔에서 `PRINT 6*7`에 `42`로 응답하는 것과 debugprobe의 USB 열거가 끝나고 CDC가 연결되는 것이다.
  - core1 기동, FIFO, `multicore_lockout`처럼 멀티코어 경로에서 생긴 문제는 이 작업에서 고친다.
  - 멀티코어와 무관한 주변장치·USB 문제로 목표 동작에 못 미치면 호환성 문서에 기록하고 이슈를 따로 연다. 이 경우도 완료로 본다.
- GP2040-CE와 PicoBB는 다시 실행해 결과를 호환성 문서에 기록한다. 통과는 기준이 아니다. GP2040-CE는 USB HID 장치이고, PicoBB 이미지는 Pico W용이라 CYW43 초기화에서 막힐 수 있다.
- 기존 검사가 그대로 통과한다. `pnpm verify`와 데모 통합 테스트(`test:bootrom-boot`, `test:flash-write`, `test:kaluma`, `test:mcujs`, `test:picoruby`, `test:zeptoforth`, `test:micropython-spi`)가 대상이다.

## 범위 밖

- GDB 서버의 core1 지원. 이 결정 당시에는 GDB가 core0만 봤다. 이후 코어를 GDB 스레드로 보이게 했다. 계약은 [멀티코어](../design/06-multicore.md)의 "공개 API" 절에 있다.
- 두 코어가 같은 SRAM 뱅크에 동시에 접근할 때 생기는 버스 경합 지연.
- PSM으로 core0 전원을 끄는 동작.
- RP2350.

## 피할 결과

- core1을 쓰지 않는 펌웨어가 느려지는 것. core1이 bootrom의 `wait_for_vector`에서 WFE로 잠든 동안 실행 비용이 없어야 한다.
- bootrom의 기동 절차를 JS로 다시 쓰는 것. 실제 bootrom과 어긋나는 경로가 생긴다.
- 공개 API `rp2040.core`의 의미가 바뀌는 것. 계속 core0을 가리킨다.

## 결정

### core1은 실제 bootrom을 실행한다

- core1은 칩 리셋과 PSM의 core1 리셋 해제에서 bootrom 리셋 벡터로 시작한다. 하드웨어와 같다.
- `SIO.CPUID`가 1이면 bootrom이 core1 경로(`wait_for_vector`)로 들어간다. 기동 절차(0, 0, 1, VTOR, SP, 진입점을 보내고 같은 값을 돌려받는 순서)는 bootrom 코드가 처리한다. 데이터시트 §2.8.2가 절차를 정한다.
- `multicore_reset_core1` 뒤 다시 띄우는 경우도 같은 경로를 탄다. core1이 bootrom에서 FIFO를 비우고 0을 보내는 동작을 따로 구현하지 않는다.

### 기각한 대안

- JS가 기동 절차를 흉내 내는 방식. FIFO 모델이 bootrom 대신 응답하고 절차가 끝나면 core1 PC를 진입점으로 바꾼다. bootrom을 싣지 않은 환경에서도 동작하는 장점이 있다. 기각 이유는 아래와 같다.
  - bootrom 코드를 JS로 다시 쓰는 셈이다. core1 리셋 중 어느 지점에서든 절차를 다시 시작하는 견고성(§2.8.2)을 따로 맞춰야 한다.
  - 데모와 통합 테스트는 모두 실제 bootrom(`bootromB1`)을 싣는다. 흉내 낼 이유가 되는 환경이 테스트 밖에 없다.
- FIFO가 받은 값을 그대로 돌려주기만 하는 방식. 기동 절차는 통과하지만 core1 코드가 실행되지 않아 펌웨어가 다음 단계에서 멈춘다.

### 명령 단위로 번갈아 실행한다

- 코어마다 자기 시각을 둔다. 시각이 늦은 코어가 다음 명령 하나를 실행한다. 시각이 같으면 core0이 먼저다.
- 시계는 실행 중인 코어 시각의 최솟값까지 진행한다. 시계 알람은 그 시점에 처리된다.
- 근거: spinlock·FIFO·SEV 핸드셰이크는 다른 코어의 다음 명령에서 바로 보여야 한다. 여러 명령을 묶어 실행하면 핸드셰이크마다 묶음 길이만큼 지연이 생기고, 코어 사이 경쟁 순서가 하드웨어와 달라진다.
- 데이터시트의 동시 접근 규칙과 맞는다. 같은 사이클에 두 코어가 같은 spinlock을 잡으려 하면 core0이 이긴다(§2.3.1.3). GPIO 레지스터 동시 쓰기는 core0이 먼저 쓴 것처럼 처리한다(§2.3.1.2).
- 비용: 두 코어가 모두 깨어 있으면 명령당 처리량이 대략 절반이 된다(추정). WFE·WFI로 잠든 코어, lockup된 코어, PSM이 리셋 상태로 잡아 둔 코어는 실행하지 않는다.

## 결과

- `rp2040.cores`가 두 코어를 가진다. `rp2040.core`는 `rp2040.cores[0]`이다.
- 코어에 묶인 블록(SIO의 CPUID·FIFO 한쪽·나눗셈기·보간기, PPB의 NVIC·SysTick·SCB)은 "지금 버스에 접근하는 코어"로 레지스터를 고른다.
- `loadBootrom()`을 부르지 않은 `RP2040`에서는 core1을 실행하지 않는다. bootrom이 없으면 core1이 0번지의 빈 벡터로 시작해 의미 없는 명령을 실행하기 때문이다.
- 검증 방법은 [멀티코어](../design/06-multicore.md)의 "검증" 절에 있다.
