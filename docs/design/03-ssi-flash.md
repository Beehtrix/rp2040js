# SSI와 flash 쓰기

`RPSSI`(`packages/rp2040js/src/peripherals/ssi.ts`)는 DR0 프레임을 `SPIFlash`(`spi-flash.ts`)에 전달한다. `RPIOQSPI`(`io-qspi.ts`)는 QSPI SS 핀의 레벨을 정한다. `RP2040.ssi`와 `RP2040.ioQspi`가 두 객체를 가진다.

- `SPIFlash`는 `RP2040.flash` 배열을 직접 바꾼다. XIP 읽기(`RPBus`)는 같은 배열을 읽는다.
- 쓰기·지우기는 즉시 끝난다. 전송 시간과 WIP는 모델링하지 않는다.

## CS 레벨

`RPIOQSPI.ssPadHigh`가 SS pad 레벨을 계산하고, 값이 바뀔 수 있는 시점마다 `RPSSI.updateChipSelect()`가 flash에 알린다. 호출 시점은 IO_QSPI CTRL 쓰기, SSI `SER`·`SSIENR` 쓰기, DR0 쓰기, SR 읽기다.

| 조건                        | SS pad                                           |
| --------------------------- | ------------------------------------------------ |
| FUNCSEL 0(`xip_ss_n`)       | SSI가 구동한다. OUTOVER·OEOVER를 적용한다.       |
| FUNCSEL 0이 아님(리셋 0x1f) | 구동하는 쪽이 없다. pad의 pull-up 때문에 high다. |

- SSI가 내리는 CS는 `SER` 비트 0과 `SSIENR`이 켜져 있고 첫 프레임을 쓴 뒤부터 low다.
- 펌웨어가 SR을 읽으면 CS가 올라간다. 하드웨어는 송신 FIFO가 빌 때 CS를 올린다. 전송이 즉시 끝나는 모델에서는 SR로 유휴를 확인한 시점과 같다고 본다. 이 해석은 데이터시트에 없는 가정이다.
- bootrom의 `flash_range_*`는 OUTOVER로 CS를 직접 내리고 올린다. 이 경로는 위 가정을 쓰지 않는다.

## flash 명령

- 명령은 CS가 내려갈 때 시작하고 올라갈 때 확정한다. 주소를 다 받지 못한 erase는 무시한다.
- page program은 256바이트 페이지 버퍼에 모았다가 CS가 올라갈 때 기존 값과 AND로 쓴다.
- READ DATA(`0x03`)는 주소 3바이트 뒤부터 그 주소의 바이트를 차례로 돌려준다. 주소는 flash 끝에서 0번지로 감긴다. bootrom의 flash 부팅은 이 명령으로 부트 2단계를 읽는다(§2.8.1.2).
- CTRLR0의 SCPH·SCPOL·SPI_FRF는 DR0 프레임 전달에 영향을 주지 않는다. bootrom B1은 CRC가 맞지 않으면 SCPH·SCPOL 네 조합을 32번씩 바꿔 가며 `0x03` 읽기를 128번 반복한다(실행 기록, CTRLR0 `0x70000`·`0x70040`·`0x70080`·`0x700c0`). 모델은 첫 읽기에서 같은 데이터를 돌려준다.
- 지원하지 않는 명령은 응답 0을 돌려주고 flash를 바꾸지 않는다.
- RDSR2의 QE는 켜진 채로 시작한다. 부트 2단계가 QE를 확인하고 꺼져 있을 때만 상태 레지스터를 쓴다.

## bootrom을 건너뛰는 경우

bootrom은 부트 2단계 전에 FUNCSEL 0과 `SER`=1을 쓴다. 두 레지스터의 리셋값은 FUNCSEL 0x1f(표 331)와 `SER` 0(표 608)이다. bootrom 없이 `0x10000000`부터 시작하면 두 값을 먼저 써야 한다. 쓰지 않으면 SS가 high라 부트 2단계의 상태 레지스터 확인이 `0xff`를 읽는다.

`RP2040.bootFromFlash()`가 두 값을 쓰고 PC를 `0x10000000`에 둔다. 데모도 이 메서드로 시작한다.

bootrom B1은 flash 부팅에서 RESETS의 TIMER·IO_QSPI·PADS_QSPI만 리셋에서 푼다(실행 기록: SET·CLR `0x200240`, 다시 SET·CLR `0x240`). 다른 블록은 표 203 리셋값대로 리셋 상태다. `bootFromFlash()`도 이 세 블록만 푼다. `test:bootrom-boot`가 부트 2단계 진입 때의 `RESET` 값(`0x1dffdbf`)으로 둘을 확인한다.

## 리셋

`RP2040.reset()`은 QSPI·XIP 경로를 리셋값으로 돌린다. XIP 캐시 SRAM 내용은 지우지 않는다([버스](02-bus.md)). bootrom과 부트 2단계가 이 상태를 전제로 SSI와 flash를 설정하기 때문이다.

- `RPXIPCtrl`, `RPSSI`, `RPIOQSPI`, PADS_QSPI 레지스터를 리셋값으로 돌린다. SSI 수신 FIFO도 비운다. SSI `SPI_CTRLR0` 리셋값은 XIP_CMD 0x03이다.
- `SPIFlash.reset()`은 휘발성 상태만 지운다. WEL을 끄고 CS 구간에서 받던 명령을 확정하지 않고 버린다.
- flash 데이터와 비휘발 상태 비트(QE 등)는 그대로다. `RP2040.flash`는 생성할 때 0xff로 채우고 리셋은 바꾸지 않는다.
- 리셋 끝에 `RPSSI.updateChipSelect()`로 CS 레벨을 다시 계산한다. 리셋 뒤 SS pad는 pull-up으로 high다.
- 가정: `reset()`은 flash 칩도 전원이 다시 들어온 것으로 본다. 실물의 RUN 핀 리셋은 SS를 pull-up으로 올리므로 받던 page program이 확정될 수 있지만, 모델은 그 명령을 버린다.
