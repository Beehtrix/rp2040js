# 외부 펌웨어 호환성

공개 배포된 RP2040 펌웨어를 에뮬레이터에서 실행한 결과다. 새 통합 테스트 후보를 고르거나 에뮬레이터 결함을 찾을 때 참고한다.

- 확인 기준: `dev` 881fdf6, 2026-12-02.
- 이미지: 각 프로젝트가 배포한 RP2040 Pico용 UF2. 직접 빌드한 이미지는 없다.
- 콘솔: 펌웨어가 쓰는 USB CDC 또는 UART0의 출력을 기록했다.
- 에뮬레이터를 고치면 결과가 바뀔 수 있다. 표를 인용하기 전에 해당 펌웨어를 다시 실행한다.

## 결과 요약

| 펌웨어                        | 콘솔    | 결과      | 확인 방법                                   |
| ----------------------------- | ------- | --------- | ------------------------------------------- |
| MicroPython                   | USB CDC | 통과      | `ci-micropython.yml`                        |
| Kaluma 1.2.1                  | USB CDC | 통과      | `pnpm test:kaluma`, `ci-kaluma.yml`         |
| zeptoforth 1.17.2.2 `kernel`  | UART0   | 통과      | `pnpm test:zeptoforth`, `ci-zeptoforth.yml` |
| zeptoforth 1.17.2.2 `full`    | UART0   | 통과      | 수동 실행                                   |
| AtomVM 0.6.6                  | USB CDC | 부팅 통과 | 수동 실행                                   |
| PicoRuby R2P2-FEMTORUBY 4.0.5 | USB CDC | 실패      | 수동 실행                                   |
| PicoMite 6.03.00              | USB CDC | 실패      | 수동 실행                                   |

## 통과

### MicroPython

- 통합 테스트 절차는 [테스트 지침](agents/testing.md#micropython-통합-테스트)에 있다.
- 확인 기준에서 실행하지 않았다. 판정은 `ci-micropython.yml`의 결과를 따른다.

### Kaluma

- REPL의 JavaScript 평가, 타이머, LittleFS 쓰기·읽기를 확인한다. 절차는 [테스트 지침](agents/testing.md#kaluma-통합-테스트)에 있다.
- 확인 기준에서 `pnpm test:kaluma`가 종료 코드 0으로 끝났다.
- 프로젝트는 더 이상 관리되지 않는다. RP2040용 UF2는 1.2.x가 마지막이다.

### zeptoforth `kernel`

- UART0 REPL 평가, RAM·flash 컴파일, watchdog 리셋 뒤 flash 정의를 확인한다. 절차는 [테스트 지침](agents/testing.md#zeptoforth-통합-테스트)에 있다.
- 확인 기준에서 `pnpm test:zeptoforth`가 종료 코드 0으로 끝났다.
- UART 입력은 에코를 받은 뒤 한 바이트씩 넣는다. `UART.feedByte`는 전송 속도를 흉내 내지 않아 32바이트 RX FIFO가 넘친다.

### zeptoforth `full`

- 배너와 ` ok`를 출력한다. `6 7 * .`에 ` 42  ok`로 응답한다.
- 이 이미지는 SysTick을 `CLKSOURCE=0`(1 µs tick)으로 쓴다. 이 경로의 회귀는 `clocks.spec.ts`의 SysTick 테스트가 막는다.
- 통합 테스트는 `kernel` 이미지로만 둔다.

### AtomVM

- 배너와 `Starting AtomVM revision 0.6.6`을 USB CDC로 출력한다.
- 이어서 `Fatal error: invalid main.avm packbeam`을 출력하고 대기한다. flash에 Erlang 앱(`main.avm`)이 없을 때의 정상 반응이다.
- 앱 실행은 확인하지 않았다. `main.avm` 이미지를 만들어 flash에 적재하면 확인할 수 있다.

## 실패

### PicoRuby R2P2-FEMTORUBY

- 확인한 동작:
  - UART0로 부팅 로그와 `USB mounted!`를 출력한다.
  - LittleFS를 `0x10180000`에 포맷한다.
  - USB CDC가 연결된다.
- 실패: Ruby 쪽 첫 출력 `Initializing FLASH disk...`와 `Starting shell...`이 어느 콘솔에도 나오지 않는다. 명령 입력에도 응답하지 않는다.
- 멈춘 위치: `0x10000e84`·`0x10000e86`의 `wfi`·`bx lr` 대기 루프. 0.5초 동안 IRQ16(TIMER_IRQ_0) 501회, IRQ47(사용자 IRQ 31) 511회, USBCTRL 6회 진입했다.
- 원인은 찾지 못했다. 다음 단계는 심볼이 있는 ELF를 직접 빌드해 대기 루프를 부른 함수를 찾는 것이다.

### PicoMite

- 기본 `onWatchdogTrigger`(경고 로그만 남김)에서는 아무것도 출력하지 않는다. 부팅 중 watchdog 만료를 기다린다.
- 처리기에서 `RP2040.reset()`을 부르면 리셋 뒤 SIO FIFO(`FIFO_ST` 0x50, `FIFO_RD` 0x58)를 계속 읽는다. core1 기동 응답을 기다리는 것으로 보인다.
- 원인: rp2040js는 코어를 하나만 구현한다. SIO FIFO와 core1이 생기기 전에는 쓸 수 없다.
- 이미지: `PicoMite_Firmware.zip`의 `PicoMiteRP2040USBV6.03.00.uf2`.

## 시도하지 않은 후보

| 후보                                                            | 이유                                                              |
| --------------------------------------------------------------- | ----------------------------------------------------------------- |
| TinyGo, NuttX, arduino-pico, Moddable, uLisp, MicroLua, picolua | 배포 UF2가 없다. `ci-pico-sdk.yml`처럼 CI에서 빌드해야 한다.      |
| debugprobe                                                      | USB 벤더 인터페이스와 PIO를 쓴다. 호스트 측 검사 도구가 필요하다. |
| MicroBlocks                                                     | 콘솔이 바이너리 프로토콜이다. 검사 스크립트가 더 복잡하다.        |
| Mecrisp-Stellaris                                               | 시간 관계로 실행하지 않았다.                                      |
| FUZIX, snek                                                     | FUZIX는 저장소가 보관됐다. snek은 마지막 릴리스가 2024-11이다.    |
| Espruino                                                        | RP2040 포트를 찾지 못했다.                                        |

## 이미지 출처

| 펌웨어     | 출처                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| Kaluma     | `ci-kaluma.yml`의 `env`                                                                                 |
| zeptoforth | `ci-zeptoforth.yml`의 `env`. `full`은 같은 tarball의 `bin/1.17.2.2/rp2040/zeptoforth_full-1.17.2.2.uf2` |
| AtomVM     | `atomvm/AtomVM` GitHub 릴리스 v0.6.6의 `AtomVM-pico-v0.6.6.uf2`                                         |
| PicoRuby   | `picoruby/picoruby` GitHub 릴리스 4.0.5의 `R2P2-FEMTORUBY-4.0.5-PICO-20260929-604666ec.uf2.gz`          |
| PicoMite   | `https://geoffg.net/Downloads/picomite/PicoMite_Firmware.zip`                                           |

## 다시 실행하기

`apps/demo`에서 실행한다. `pnpm build`를 먼저 실행한다.

- UART0 콘솔: `pnpm start --image <uf2>`가 UART0 출력을 콘솔에 쓴다.
- USB CDC 콘솔: `pnpm start:micropython --image <uf2>`가 CDC를 연결하고 출력을 쓴다.
- 판정: 배너, 프롬프트, 명령 응답이 나오는지 본다. 출력이 없으면 `--expect-text`를 쓰지 않은 채 `timeout`으로 끝내고 PC와 인터럽트 진입을 조사한다.
