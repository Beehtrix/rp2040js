# 테스트 작성과 유지

라이브러리의 소스·테스트와 데모 통합 테스트에 적용한다. 실행 시점은 [공통 검증 게이트](./workflow-shared.md#검증-게이트)를 따른다.

## 작성 판단

- 외부에서 관찰하는 계약과 놓치기 쉬운 실패를 한 줄로 정한다. 이 문장을 한국어 테스트 제목으로 쓴다.
- 변경한 API, 레지스터, 필드 이름으로 기존 테스트를 찾는다. 같은 결함을 검증하면 기존 테스트에 필요한 단언을 더한다.
- 경계 조건은 같은 분기를 반복하지 않는다. 마지막 유효값과 첫 무효값을 쓴다.
- 회귀 테스트는 수정 전 증상을 재현한다. 테스트를 먼저 실행할 수 없으면 이유와 대체 검증을 기록한다.
- 타입이 차단하는 조합, 단순 위임, 외부 도구 자체의 동작은 생략한다. 기존 검증은 유지한다.

## 대표 계약

- Cortex-M0+ 명령어 실행 결과, 레지스터, 플래그, 사이클 수.
- 주변장치 레지스터의 읽기·쓰기 마스크, 쓰기로 지우는 비트, 원자적 레지스터 접근.
- 가상 시계 기준의 타이머 카운터, 알람, `clk_sys` 변경 뒤의 실행 시간.
- UF2 적재, 파일시스템 이미지 적재, USB CDC 입출력. 이 계약은 [MicroPython 통합 테스트](#micropython-통합-테스트), [Kaluma 통합 테스트](#kaluma-통합-테스트), [mcujs 통합 테스트](#mcujs-통합-테스트), [PicoRuby 통합 테스트](#picoruby-통합-테스트)가 확인한다. UART0 입출력은 [zeptoforth 통합 테스트](#zeptoforth-통합-테스트)가 확인한다.
- 통합 테스트로 쓰지 않은 외부 펌웨어의 실행 결과와 실패 원인은 [외부 펌웨어 호환성](../firmware-compatibility.md)에 있다. 새 펌웨어 통합 테스트를 추가하거나 결과가 바뀌면 이 문서도 고친다.

## 개발과 실행

- 정해진 레지스터 동작, 사이클 계산, 재현한 버그는 RED와 GREEN을 확인한다.
- 레지스터 동작의 기대값은 데이터시트 절·표 번호를 근거로 정한다. 근거 기록은 [데이터시트 근거](./extra-checks.md#데이터시트-근거)를 따른다.
- 문서, 이름, 도구 설정은 동작을 보호하는 기존 검사를 사용한다. 패키지 경계처럼 기존 검사가 실행하지 않는 위험에는 그 경계만 검증하는 검사를 둔다.
- 구현 중에는 고친 파일의 테스트를 돌린다. 공용 설정과 패키지 경계를 바꾸면 전체 검증을 실행한다.
- 라이브러리 테스트는 `packages/rp2040js/src/**/*.spec.ts`에 인접 배치한다. Vitest는 이 경로만 찾는다. 공개 동작은 `RP2040`과 주변장치 API로 관찰한다. 테스트 데이터는 필요한 레지스터, 메모리, 핀 상태만 설정한다.
- 호출 횟수·인자는 그 자체가 계약일 때 단언한다.

## 테스트 보조 코드

새 보조 코드를 만들기 전에 아래를 먼저 쓴다.

| 위치                                                 | 용도                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/rp2040js/test-utils/create-test-driver.ts` | `createTestDriver()`가 명령어 테스트용 `ICortexTestDriver`를 만든다. 기본값은 `RP2040TestDriver`다.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `packages/rp2040js/test-utils/test-driver-gdb.ts`    | `TEST_GDB_SERVER`에 호스트를 지정하면 `GDBTestDriver`가 포트 3333의 GDB 서버에서 같은 테스트를 실행한다. 이 경로는 실행해 보지 않았다.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `packages/rp2040js/test-utils/gdbclient.ts`          | GDB 원격 프로토콜 클라이언트. `debug/gdbdiff.ts`도 쓴다.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `packages/rp2040js/src/clock/mock-clock.ts`          | `MockClock.advance()`가 가상 시계를 마이크로초 단위로 진행한다.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `packages/rp2040js/src/utils/assembler.ts`           | 테스트가 쓰는 Thumb 명령어 인코더.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `packages/rp2040js/src/utils/pio-assembler.ts`       | 테스트가 쓰는 PIO 명령어 인코더.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `apps/demo/test/harness/`                            | 데모 통합 테스트의 보조 코드. 실행 스크립트 `emulator-run.ts`와 `micropython-run.ts`도 `prepareChip()`을 쓴다. `chip.ts`의 `prepareChip()`이 칩 준비, `imageFromArgs()`가 `--image` 인자, `countWatchdogResets()`가 watchdog 리셋 횟수를 맡는다. `serial.ts`의 `createUsbCdcLink()`와 `createUartLink()`가 시리얼 입출력, `repl.ts`의 `runRepl()`이 단계 실행을 맡는다. `runRepl()`은 `bootFromFlash()` 부팅과 프롬프트가 있는 REPL을 전제한다. 줄은 `stripAnsi()`로 ESC 7·8과 CSI 제어 코드를 지운 뒤 비교한다. 오류 패턴은 테스트마다 정한다. |

`test-utils`는 배포하지 않는다. `src` 안의 보조 코드는 `dist`에 들어가지만 공개 진입점에서 내보내지 않는다.

## MicroPython 통합 테스트

데모가 공식 MicroPython UF2를 실행하고 USB CDC 출력에서 문자열을 기다린다. 데모는 `apps/demo`에서 실행되므로 이미지도 그 디렉터리에 둔다. 절차는 `.github/workflows/ci-micropython.yml`과 같다.

1. 라이브러리를 빌드한다.

   ```sh
   pnpm install --frozen-lockfile
   pnpm build
   ```

2. `littlefs-python`을 설치할 Python 3.10 가상 환경을 만든다. Python 3.12에서는 `apps/demo/test/requirements.txt`의 `littlefs-python` 설치가 실패했다. `setuptools<70`을 함께 설치한다.

   ```sh
   VENV="${TMPDIR:-/tmp}/rp2040js-littlefs"
   uv venv --python 3.10 --seed "$VENV"
   "$VENV/bin/pip" install 'setuptools<70' -r apps/demo/test/requirements.txt
   ```

3. 펌웨어를 받고 `main.py`를 담은 LittleFS 이미지를 만든 뒤 실행한다. 데모는 `littlefs.img`가 있으면 플래시에 적재한다.

   ```sh
   cd apps/demo
   curl -o micropython.uf2 https://micropython.org/resources/firmware/RPI_PICO-20230426-v1.20.0.uf2
   "$VENV/bin/python" test/mklittlefs.py littlefs.img test/micropython/main.py
   timeout 10 pnpm start:micropython --image micropython.uf2 --expect-text "Hello, MicroPython!"
   ```

4. SPI 테스트는 `micropython.uf2`와 `littlefs-spi.img`를 고정 이름으로 읽는다.

   ```sh
   "$VENV/bin/python" test/mklittlefs.py littlefs-spi.img test/micropython/main-spi.py
   timeout 10 pnpm test:micropython-spi "hello world" "h" "0123456789abcdef0123456789abcdef0123456789abcdef"
   ```

- `--expect-text`는 문자열을 찾으면 `TEST PASSED.`를 출력하고 종료 코드 0으로 끝난다.
- 3단계의 이미지 생성을 건너뛰면 펌웨어가 REPL에서 멈춰 `timeout`이 종료 코드 124로 끝난다.
- `*.uf2`와 `*.img`는 Git에서 제외한다.

## Kaluma 통합 테스트

데모가 Kaluma(JavaScript 런타임) UF2를 실행하고 USB CDC REPL로 명령을 보낸다. 절차는 `.github/workflows/ci-kaluma.yml`과 같다. 펌웨어 버전과 SHA-256은 워크플로의 `env`가 정한다.

```sh
pnpm build
cd apps/demo
curl -fsSL -o kaluma.uf2 https://github.com/kaluma-project/kaluma/releases/download/1.2.1/kaluma-rp2-pico-1.2.1.uf2
timeout 30 pnpm test:kaluma
```

- 첫 프롬프트를 받은 뒤 명령을 하나씩 보낸다. 결과 줄에서 기대 문자열을 찾으면 다음 명령으로 넘어간다.
- 기대 문자열은 명령 안에서 조립한다. REPL이 되돌려 보내는 명령 줄과 결과 줄을 구분하기 위해서다.
- `Error`가 든 줄을 받으면 종료 코드 1로 끝난다. 프롬프트나 결과가 오지 않으면 `timeout`이 종료 코드 124로 끝낸다.
- Kaluma는 RP2040 Pico용 UF2를 1.2.x까지만 배포한다. 이후 릴리스의 UF2는 RP2350용이다.
- Kaluma 1.2.1의 `fs.writeFile`은 TypedArray만 받는다. Node.js의 `writeFileSync`는 없다.
- 로컬에서 통과했다. 워크플로 자체는 GitHub 러너에서 실행하지 못했다.

## mcujs 통합 테스트

데모가 mcujs(JavaScript 런타임) UF2를 실행하고 USB CDC REPL로 명령을 보낸다. 절차는 `.github/workflows/ci-mcujs.yml`과 같다. 펌웨어 버전과 SHA-256은 워크플로의 `env`가 정한다.

```sh
pnpm build
cd apps/demo
curl -fsSL -o mcujs.uf2 https://github.com/mcu-js/mcujs/releases/download/v0.1.0/mcujs-0.1.0-pico.uf2
timeout 30 pnpm test:mcujs
```

- CDC를 열면 펌웨어가 배너와 첫 프롬프트(`> `)를 보낸다. 첫 프롬프트를 받은 뒤 명령을 하나씩 보낸다.
- 기대 문자열은 명령 안에서 조립한다. Kaluma 테스트와 같은 이유다.
- GPIO 단계는 결과 줄을 받은 뒤 호스트 쪽 `rp2040.gpio[25].value`가 high인지도 확인한다.
- 재부팅 단계는 `countWatchdogResets()`로 리셋 횟수를 센다. 리셋 횟수가 1이고 `index.js`의 출력이 와야 통과한다. 칩을 리셋하지 않으면 출력이 오지 않아 `timeout`이 종료 코드 124로 끝낸다.
- `Error`가 든 줄을 받으면 종료 코드 1로 끝난다.
- 로컬에서 통과했다. 워크플로 자체는 GitHub 러너에서 실행하지 못했다.

## PicoRuby 통합 테스트

데모가 R2P2 PicoRuby(FemtoRuby) UF2를 실행하고 USB CDC 셸과 `irb`로 명령을 보낸다. 절차는 `.github/workflows/ci-picoruby.yml`과 같다. 펌웨어 버전, 자산 이름, gz 파일의 SHA-256은 워크플로의 `env`가 정한다.

```sh
pnpm build
cd apps/demo
curl -fsSL -o picoruby.uf2.gz https://github.com/picoruby/picoruby/releases/download/4.0.5/R2P2-FEMTORUBY-4.0.5-PICO-20260929-604666ec.uf2.gz
gunzip -f picoruby.uf2.gz
timeout 60 pnpm test:picoruby
```

- 펌웨어는 CDC를 3개 노출하고 셸을 첫 CDC에 낸다. `USBCDC`가 다른 CDC를 고르면 출력이 오지 않아 `timeout`이 종료 코드 124로 끝낸다.
- 명령은 셸(`$> `)이나 `irb`(`irb> `) 프롬프트를 받은 뒤 보낸다. 부팅 중 `Press 's' to skip` 대기에 입력이 들어가면 시작 스크립트를 건너뛰고, 셸 시작 때의 터미널 상태 조회(`ESC[5n`)가 입력을 소비한다.
- 프롬프트는 공백 문자가 막 들어왔을 때, 명령을 보낸 뒤 줄바꿈을 받은 다음에만 인정한다. 줄 편집기가 프롬프트 뒤에 escape sequence를 이어 보내기 때문이다.
- `ESC[5n`에는 답하지 않는다. 답하면 셸이 줄마다 커서 위치(`ESC[6n`)를 묻는 모드로 바뀐다.
- 기대 줄은 escape sequence를 뺀 줄 전체와 비교한다. 줄 편집기가 입력을 프롬프트와 함께 다시 그려서 명령 줄과 결과 줄이 섞이지 않게 기대값을 고른다.
- `sleep_ms` 단계는 시뮬레이션 시간이 100 ms 이상 지났는지, GPIO 단계는 `rp2040.gpio[25].value`가 high인지도 확인한다.
- 재부팅 단계는 `countWatchdogResets()`로 리셋 횟수를 센다. 리셋 횟수가 1이고 `Starting shell...`이 다시 와야 통과한다.
- FemtoRuby의 `File.read`는 빈 문자열을 돌려준다. 파일은 `File.open`의 인스턴스 `read`로 읽는다.
- `Error`, `error:`, `command not found`가 든 줄을 받으면 종료 코드 1로 끝난다.
- 로컬에서 통과했다. 워크플로 자체는 GitHub 러너에서 실행하지 못했다.

## zeptoforth 통합 테스트

데모가 zeptoforth(Forth 런타임) 커널 UF2를 실행하고 UART0 REPL로 명령을 보낸다. 절차는 `.github/workflows/ci-zeptoforth.yml`과 같다. 펌웨어 버전과 tarball SHA-256은 워크플로의 `env`가 정한다.

```sh
pnpm build
cd apps/demo
curl -fsSL -o zeptoforth.tar.gz https://github.com/tabemann/zeptoforth/releases/download/v1.17.2.2/zeptoforth-1.17.2.2.tar.gz
tar -xzf zeptoforth.tar.gz -O zeptoforth-1.17.2.2/bin/1.17.2.2/rp2040/zeptoforth_kernel-1.17.2.2.uf2 > zeptoforth_kernel.uf2
timeout 30 pnpm test:zeptoforth
```

- 부팅 뒤 커널이 내는 ` ok` 줄을 받으면 명령을 하나씩 보낸다. 결과 줄 끝에서 기대 문자열을 찾으면 다음 명령으로 넘어간다.
- `createUartLink()`가 앞 바이트의 에코를 받은 뒤 다음 바이트를 보낸다. `UART.feedByte`는 전송 속도를 흉내 내지 않아 한꺼번에 넣으면 32바이트 RX FIFO가 넘치고 입력이 잘린다.
- 0x06(ACK)은 zeptoforth가 줄 처리를 마칠 때 보내는 신호다. 줄 비교에서 뺀다.
- `reboot`는 watchdog으로 칩을 리셋한다. 테스트는 `countWatchdogResets()`로 리셋 횟수를 세고, 리셋 단계는 리셋 횟수가 1일 때만 통과한다.
- `unable to parse`, `error`, `exception`이 든 줄을 받으면 종료 코드 1로 끝난다. 결과가 오지 않으면 `timeout`이 종료 코드 124로 끝낸다.
- 커널 이미지를 쓴다. `zeptoforth_full`도 SysTick CLKSOURCE=0 수정(84066f3) 뒤 REPL 응답까지 로컬에서 확인했다.
- 로컬에서 통과했다. 워크플로 자체는 GitHub 러너에서 실행하지 못했다.

## Pico SDK 통합 테스트

`.github/workflows/ci-pico-sdk.yml`이 Pico SDK로 pico-examples의 `hello_world/usb`를 빌드한다. 만든 `hello_usb.uf2`를 `pnpm start:micropython --image <경로> --expect-text "Hello, world!"`로 실행한다. 로컬에서 재현하려면 `gcc-arm-none-eabi`와 CMake가 필요하다. 이 절차는 로컬에서 실행해 보지 않았다.

## Pico dormant 통합 테스트

`.github/workflows/ci-pico-dormant.yml`이 pico-playground의 `hello_dormant_gpio`와 `hello_sleep_aon`을 빌드해 데모로 실행한다.

- SDK, pico-extras, pico-playground는 같은 릴리스 태그로 받고 커밋 해시를 확인한다. 버전은 워크플로의 `env`가 정한다.
- 이미지는 hex다. `PICO_NO_PICOTOOL`로 picotool을 받지 않는다.
- 데모의 `--wake-gpio 10`이 GPIO10을 올려 깨운다. 깨어난 횟수는 `--expect-text`·`--expect-count`로 센다. 옵션은 [README](../../README.md)에 있다.
- `hello_sleep_aon`은 RTC 알람으로 sleep(WFI)에서 깨어난다. `--wake-gpio` 없이 `--expect-text "AON Timer woke us up" --expect-count 3`으로 센다.
- RTC 알람으로 dormant에서 깨우는 `hello_dormant_aon`은 다루지 않는다. 외부 클록(GPIN) 모델이 없어 dormant 중에는 RTC가 시간을 셀 수 없다.
- `hello_dormant_gpio`는 로컬에서 같은 인자로 실행해 통과했다. `hello_sleep_aon`은 로컬에 ARM 툴체인이 없어 빌드·실행하지 못했다. 워크플로 자체는 GitHub 러너에서 실행하지 못했다.

## 멀티코어 통합 테스트

`apps/demo/test/multicore/multicore_check.c`는 pico_multicore로 core1을 띄워 8개 항목을 검사하는 펌웨어다. 데모가 bootrom부터 실행해 UART0 출력으로 판정한다. 절차는 `.github/workflows/ci-multicore.yml`과 같다. 동작 계약은 [멀티코어 설계](../design/06-multicore.md)다.

```sh
export PICO_SDK_PATH=$HOME/pico/pico-sdk   # SDK 2.2.0
export CMAKE_POLICY_VERSION_MINIMUM=3.5    # CMake 4일 때 필요
cd apps/demo/test/multicore
cmake -S . -B build && make -C build -j4
cp build/multicore_check.uf2 ../../multicore_check.uf2
cd ../../../..
pnpm build
cd apps/demo
timeout 120 pnpm test:multicore
```

- 항목: core1 기동, FIFO 왕복, core1의 FIFO 인터럽트, `multicore_lockout`, spinlock, 코어별 나눗셈기, core1 리셋 뒤 재기동, core1에서 claim한 타이머 알람.
- 항목마다 `MC PASS <이름>` 또는 `MC FAIL <이름> <설명>`을 쓰고 끝에 `MC DONE <통과>/<전체>`를 쓴다. `MC FAIL`이나 `MC DONE 8/8`이 아닌 결과를 받으면 종료 코드 1로 끝난다.
- `createUartLink()`가 UART0 출력을 읽는다. REPL이 없어 `runRepl()`은 쓰지 않는다. core0은 `bootFromFlash()` 없이 bootrom부터 실행한다.
- 빌드 산출물 `build/`와 `apps/demo/multicore_check.uf2`는 커밋하지 않는다.
- Arm GNU Toolchain 14.2.rel1, SDK 2.2.0, CMake 3.28로 로컬에서 통과했다. 멀티코어 구현 전 라이브러리(f4763c1)에서는 core1 기동에서 멈춰 `timeout`이 끝냈다. 워크플로 자체는 GitHub 러너에서 실행하지 못했다.

## 완료 전 정리

- 이번에 추가하거나 수정한 테스트만 검토한다. 중복, 탐색용, 구현 세부사항에만 의존하는 검사는 통합한다.
- 재현한 버그와 중요한 실패 경로의 유일한 검증을 유지한다.
- 기존 테스트를 약화하거나 제거할 경우 계약, 대체 검증, 이유를 함께 기록한다.
- 커버리지 수치와 테스트 개수를 완료 기준으로 쓰지 않는다. 테스트가 보호하는 동작을 기록한다.
