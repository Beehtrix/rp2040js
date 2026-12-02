# 인터럽트 레지스터 묶음

주변장치 하나의 raw·enable·force·status 레지스터와 IRQ 라인 갱신이다. 구현은 `packages/rp2040js/src/peripherals/interrupt-registers.ts`의 `InterruptRegisters`다. 주변장치가 `BasePeripheral.interrupts` 필드에 하나씩 가진다.

## 레지스터 이름

| 레지스터 | 묶음의 이름 | 접근                                    |
| -------- | ----------- | --------------------------------------- |
| INTR     | raw         | 읽기 전용                               |
| INTE     | enable      | 읽기·쓰기                               |
| INTF     | force       | 읽기·쓰기. 없는 주변장치가 있다.        |
| INTS     | status      | 읽기 전용. `(raw & enable) \| force`다. |

UART의 RIS·IMSC·MIS·ICR처럼 이름과 배치가 다른 주변장치도 같은 역할로 설정한다.

## 구성

| 역할                                | 담당                                                                            |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| raw 비트, enable·force, status 계산 | `InterruptRegisters`                                                            |
| clear offset 쓰기와 원자적 별칭     | `InterruptRegisters.write()`                                                    |
| IRQ 라인 레벨 보내기                | `InterruptRegisters`가 생성자로 받은 라인 설정 함수(`IrqLineSetter`)를 부른다.  |
| raw 비트를 켜고 끄는 조건           | 주변장치. 조건은 주변장치가 알고, 켜고 끄는 호출만 `InterruptRegisters`에 한다. |
| 인터럽트가 아닌 레지스터            | 주변장치                                                                        |
| 레지스터 읽기·쓰기 연결             | `BasePeripheral`                                                                |

`InterruptRegisters`는 칩 모델을 import하지 않는다. 라인 설정 함수만 받는다. 주변장치는 `(irq, level) => this.rp2040.setInterrupt(irq, level)`를 넘긴다.

## 설정

`InterruptRegistersConfig`는 생성자에서 한 번 받는다.

- `bits`: 인터럽트 비트의 마스크. raw, enable, force가 이 마스크로 잘린다. `computed()`의 반환값도 같다.
- `intr`: INTR의 offset.
- `irq`: 단일 그룹의 IRQ 번호 또는 번호 배열. `groups`와 함께 쓰지 않는다.
- `groups`: 그룹 목록. 그룹이 둘 이상이거나 배치가 표준과 다를 때 쓴다. `irq`와 함께 쓰지 않는다.
- `clear`: 쓰면 raw를 지우는 offset 목록. 생략하면 `[intr]`다. 빈 배열이면 clear offset이 없다.
- `computed`: 레지스터가 아닌 상태에서 계산하는 raw 비트를 돌려주는 함수. raw를 읽을 때마다 부른다.

그룹은 `irq`, `enable`, `status`, `force`(선택)의 offset을 가진다. `standardGroup(irq, enable)`은 force를 `enable + 4`, status를 `enable + 8`로 채운다. `irq`만 지정하면 `standardGroup(irq, intr + 4)` 한 그룹이다.

그룹의 `irq`는 두 형태다.

- 번호 하나: status가 0이 아니면 라인이 높다.
- 번호 배열: status의 비트 i가 `irq[i]` 라인을 구동한다. 배열보다 높은 비트는 라인이 없다.

`clear`의 항목은 두 형태다.

- 숫자: 그 offset에 쓰면 쓴 값의 1인 비트를 모두 지운다.
- `{ offset, bits }`: 쓴 값에 `bits`를 AND한 비트만 지운다.

clear offset은 INTR이나 status offset과 같아도 되고 달라도 된다. 같으면 읽을 때 그 레지스터의 값을, 쓰면 raw를 지운다. 다르면 읽을 수 없다.

생성자는 다음 경우에 `RangeError`를 던진다. 실행 중에는 예외를 던지지 않는다.

- `irq`와 `groups`가 둘 다 없거나 둘 다 있다.
- `groups`가 비어 있다.
- `bits`가 0이다.
- `irq` 배열이 비었거나 32개를 넘는다.
- 두 역할이 같은 offset을 쓴다. 단, clear offset이 INTR이나 status offset과 같은 것은 허용한다.
- `clear`에 같은 offset이 두 번 있다.

## raw와 status

- 래치 raw는 `set`, `clear`, `assign`, clear offset 쓰기가 바꾸는 비트다.
- 유효 raw는 `래치 raw | computed()`에 `bits`를 씌운 값이다.
- INTR 읽기와 `raw` 속성은 유효 raw를 돌려준다.
- status는 그룹마다 `(유효 raw & enable) | force`다. force가 없는 그룹은 force가 0이다.
- INTR 읽기는 force를 섞지 않는다.
- `set`, `clear`, `assign`의 반환값은 래치 raw가 바뀌었는지다.
- `computed()` 비트는 clear offset 쓰기로 지워지지 않는다. 계산 상태가 바뀌어야 내려간다.
- 칩 리셋과 블록 리셋 값은 raw, enable, force 모두 0이다. 리셋값이 다른 레지스터는 주변장치가 `reset()` 뒤에 `write()`로 준다.

## 쓰기

`write(offset, operand, atomicType)`의 반환값은 이 묶음이 쓰기를 처리했는지다.

| offset                    | 동작                                                                                        | 반환    |
| ------------------------- | ------------------------------------------------------------------------------------------- | ------- |
| clear offset              | `operand`의 1인 비트를 래치 raw에서 지운다. `{ offset, bits }`는 `bits` 안의 비트만 지운다. | `true`  |
| enable·force              | 현재 값에 `atomicType`을 적용하고 `bits`를 씌워 저장한다.                                   | `true`  |
| INTR·status(clear에 없음) | 읽기 전용이라 처리하지 않는다. 라인을 보내지 않는다.                                        | `false` |
| 맡지 않은 offset          | 처리하지 않는다. 라인을 보내지 않는다.                                                      | `false` |

- `operand`는 쓴 원래 값이다. 별칭이 읽은 값과 섞은 결과가 아니다.
- `atomicType`이 0이면 `operand`를 그대로 저장한다. 1(XOR), 2(SET), 3(CLR)은 현재 값에 적용한다.
- 그 밖의 `atomicType`은 `atomicUpdate`의 규칙을 따른다. 경고를 남기고 `operand`를 쓴다.
- clear offset 쓰기는 별칭 종류와 상관없이 `operand`의 1인 비트를 지운다. 주변장치는 `rawWriteValue`를 읽지 않는다.
- 별칭이 INTR에서 어떻게 동작해야 하는지 데이터시트에 규정이 없다. 하드웨어에서 확인하지 않았다.

## IRQ 라인 규칙

- `set`, `clear`, `assign`, `refresh`, `reset`은 호출마다 모든 라인을 현재 레벨로 보낸다.
- `write()`는 `true`를 돌려줄 때만 모든 라인을 보낸다.
- 라인 레벨이 이전과 같은지 비교해 거르지 않는다. 같은 레벨의 처리는 `Nvic.setLine`이 맡는다([NVIC](./09-nvic.md)의 "pending 래치").
- 호출 횟수와 순서는 계약이다. 테스트가 호출 기록을 단언한다.
- 그룹이 둘이면 선언한 순서대로 보낸다. DMA는 IRQ0, IRQ1 순서이고 PIO는 `firstIrq`, `firstIrq + 1` 순서다.
- 라인 설정 함수는 호출 시점에 `rp2040.setInterrupt`를 찾는다. 테스트가 생성 뒤에 `rp2040.setInterrupt`를 바꿔도 호출이 가로채진다.
- `computed()`의 입력이 바뀌면 주변장치가 `refresh()`를 부른다. `InterruptRegisters`는 입력을 지켜보지 않는다.

## 메서드

| 메서드                         | 동작                                                              |
| ------------------------------ | ----------------------------------------------------------------- |
| `set(bits)`                    | 래치 raw 비트를 켠다. 바뀌었으면 `true`.                          |
| `clear(bits)`                  | 래치 raw 비트를 끈다. 켜져 있던 비트가 있으면 `true`.             |
| `assign(mask, value)`          | `mask` 안의 래치 raw 비트를 `value`로 맞춘다. 바뀌었으면 `true`.  |
| `refresh()`                    | 라인을 다시 보낸다.                                               |
| `reset()`                      | raw, enable, force를 0으로 하고 라인을 보낸다.                    |
| `read(offset)`                 | INTR, enable, force, status offset이면 값, 아니면 `undefined`.    |
| `write(offset, operand, type)` | 앞 절의 표를 따른다.                                              |
| `raw`                          | 유효 raw. 읽기 전용이다.                                          |
| `status(group)`                | `group` 번호의 status. 기본은 0이다. 범위 밖 번호는 0을 돌려준다. |

## BasePeripheral 연결

- `interrupts`는 선택 필드다. 없는 주변장치는 영향이 없다.
- 쓰기: `writeUint32Atomic`이 `rawWriteValue`를 저장한 뒤 `interrupts.write()`를 먼저 부른다. `true`이면 끝낸다. `false`이면 `readUint32`, `atomicUpdate`, `writeUint32` 순서로 간다.
- 직접 쓰기: `BasePeripheral.writeUint32`가 `interrupts.write()`를 `atomicType` 0으로 부른다. 하위 클래스를 거치지 않고 `writeUint32`를 부르는 호출자와, 하위 클래스가 처리하지 않은 offset이 이 경로로 온다. `false`를 돌려받은 `write()`는 상태를 바꾸지 않으므로 두 번 불려도 영향이 없다.
- 읽기: 하위 클래스의 `readUint32`가 `switch`로 먼저 처리한다. 처리하지 않은 offset은 `super.readUint32`로 가고, 그 안에서 `interrupts.read()`를 먼저 부른다.
- 읽기는 하위 클래스가 먼저이고 쓰기는 `interrupts`가 먼저다. 그래서 주변장치는 `interrupts`가 맡은 offset을 자기 `switch`에 두지 않는다.
- 인터럽트가 아닌 레지스터가 `rawWriteValue`를 쓰는 주변장치는 계속 쓴다.

## 적용 대상

| 주변장치 | 구성                                                       | 주변장치에 남는 것                                                           |
| -------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| PWM      | 단일 그룹, INTR이 지우기                                   | 채널 wrap 때 `set`                                                           |
| ADC      | `computed`(FIFO 수준), `clear: []`                         | FIFO 변화마다 `refresh`                                                      |
| Timer    | `irq` 배열 4개                                             | 알람 발화 때 `set`                                                           |
| USB      | `clear: []`, 20비트                                        | `SIE_STATUS`·`BUFF_STATUS`에서 계산한 비트의 `assign`                        |
| DMA      | 그룹 둘, clear가 INTS0·INTS1과 겹침                        | 채널 완료 때 `set`                                                           |
| SPI      | force 없는 그룹, ICR이 RT·ROR만 지움                       | FIFO 상태에서 `assign`                                                       |
| UART     | force 없는 그룹, UARTICR이 지움                            | RX·TX 수준 비트의 `set`·`clear`·`assign`                                     |
| RTC      | `bits: 1`, `clear: []`                                     | 알람 일치 수준을 `assign`                                                    |
| CLOCKS   | `bits: 1`, `clear: []`, INTR 0xb8                          | RESUSSED 수준을 `assign`. INTE·INTF·INTS는 INTR 다음 표준 배치               |
| PIO      | `computed`(FIFO와 `irq` 플래그), 그룹 둘                   | 상태 머신이 FIFO를 바꾸면 `refresh`                                          |
| I2C      | force 없는 그룹, `computed`(TX_EMPTY·RX_FULL), `clear: []` | `IC_CLR_*` 읽기, ACTIVITY 조건부 지우기, `abortSource` 지우기, DMA 요청 갱신 |

- I2C는 `IC_CLR_*`가 읽기로 지우는 레지스터라서 `clear`로 맡기지 않는다. 지울 비트가 없을 때 라인을 다시 보내지 않도록 I2C가 `raw`를 먼저 확인한다.
- I2C의 `IC_INTR_MASK` 리셋값 0x8ff는 `reset()` 뒤 `write(IC_INTR_MASK, 0x8ff, 0)`으로 넣는다.
- 이 묶음을 쓰지 않는 곳은 IO_BANK0(`io.ts`의 INTR·INTE·INTF·INTS)와 SIO FIFO 라인(`sio.ts`)이다. 둘은 GPIO별 비트 배열이거나 레지스터 묶음 모양이 아니라서 맞추지 않았다.

## 경계와 한계

- 이 묶음은 clear offset 쓰기가 `rawWriteValue`에 기대지 않게 한다. 인터럽트가 아닌 W1C 레지스터는 주변장치가 처리한다.
- `UARTDR` 같은 읽기 부작용이 있는 레지스터의 별칭 쓰기가 읽기를 일으키는 문제는 이 묶음이 다루지 않는다. 별칭 쓰기가 SET·CLR·XOR에서 `readUint32`를 부르는 것이 원인이다. 이 호출은 `BasePeripheral.writeUint32Atomic`에 있다.
- 공개 진입점(`src/index.ts`)은 이 module을 내보내지 않는다. `BasePeripheral.interrupts`의 타입으로 선언 파일에 나타난다.

## 검증

- `interrupt-registers.spec.ts`: 칩 모델 없이 라인 설정 함수의 호출 기록만 본다. 라인 상승과 하강, 별칭, INTF와 INTS의 관계, 호출마다 라인 전송, 그룹 순서, clear 설정, 생성자 오류를 확인한다.
- `peripheral.spec.ts`: `BasePeripheral`이 `interrupts`에 읽기와 원자적 쓰기를 맡기고 맡지 않은 offset을 기존 경로로 넘기는지 확인한다.
- `InterruptRegisters`를 쓰는 주변장치의 spec이 같은 계약을 칩 모델 주소로 확인한다.
