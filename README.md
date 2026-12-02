# rp2040js

JavaScript로 구현한 Raspberry Pi Pico(RP2040) 에뮬레이터다. Node.js에서 Pico SDK 펌웨어와 MicroPython·CircuitPython UF2를 실행한다.

[![CI](https://github.com/cp949/rp2040js/actions/workflows/ci.yml/badge.svg)](https://github.com/cp949/rp2040js/actions/workflows/ci.yml)
[![MicroPython](https://github.com/cp949/rp2040js/actions/workflows/ci-micropython.yml/badge.svg)](https://github.com/cp949/rp2040js/actions/workflows/ci-micropython.yml)
[![Pico SDK](https://github.com/cp949/rp2040js/actions/workflows/ci-pico-sdk.yml/badge.svg)](https://github.com/cp949/rp2040js/actions/workflows/ci-pico-sdk.yml)
[![Pico dormant](https://github.com/cp949/rp2040js/actions/workflows/ci-pico-dormant.yml/badge.svg)](https://github.com/cp949/rp2040js/actions/workflows/ci-pico-dormant.yml)
[![Kaluma](https://github.com/cp949/rp2040js/actions/workflows/ci-kaluma.yml/badge.svg)](https://github.com/cp949/rp2040js/actions/workflows/ci-kaluma.yml)
[![zeptoforth](https://github.com/cp949/rp2040js/actions/workflows/ci-zeptoforth.yml/badge.svg)](https://github.com/cp949/rp2040js/actions/workflows/ci-zeptoforth.yml)
[![mcujs](https://github.com/cp949/rp2040js/actions/workflows/ci-mcujs.yml/badge.svg)](https://github.com/cp949/rp2040js/actions/workflows/ci-mcujs.yml)
[![PicoRuby](https://github.com/cp949/rp2040js/actions/workflows/ci-picoruby.yml/badge.svg)](https://github.com/cp949/rp2040js/actions/workflows/ci-picoruby.yml)

## 개요

- Cortex-M0+ 코어 하나로 ARMv6-M 명령어를 실행한다. RP2040의 두 번째 코어는 만들지 않는다.
- 주변장치: SIO(GPIO, 나눗셈기, 보간기), PIO 2개, DMA, UART 2개, SPI 2개, I²C 2개, ADC, PWM, 타이머, 워치독, RTC, USB 컨트롤러, 클록과 PLL.
- 칩 내부를 GDB 원격 프로토콜로 디버깅하는 서버를 제공한다.
- USB CDC 장치에 호스트로 연결해 펌웨어의 시리얼 입출력을 주고받는다.
- 부트 ROM 이미지와 펌웨어는 호출자가 공급한다.

이 저장소는 Uri Shaked가 만든 [wokwi/rp2040js](https://github.com/wokwi/rp2040js)의 포크다. npm `rp2040js` 1.4.3에서 갈라졌다. 데이터시트와 다르게 동작하던 레지스터·메모리·실행 시간을 고쳤다. 확인 과정과 남은 차이는 [하드웨어 정확도 검토](docs/rp2040-hardware-audit.md)에, 다음 배포에 들어갈 변경은 [`.changeset/`](.changeset)에 있다.

## 설치

```sh
npm install @cp949/rp2040js
```

사용 예와 공개 API는 [패키지 README](packages/rp2040js/README.md)에 있다.

## 데모

`apps/demo`는 라이브러리를 쓰는 Node CLI다. 데모 명령은 저장소 루트에서 실행하고, 작업 디렉터리는 `apps/demo`다. 기본 이미지, `--image`, `littlefs.img`, `fat12.img` 같은 상대 경로는 `apps/demo` 기준이다. 데모는 라이브러리를 빌드하지 않으므로 라이브러리 소스를 바꾼 뒤에는 `pnpm build`를 다시 실행한다.

### Pico SDK 펌웨어

[pico-examples의 hello_uart](https://github.com/raspberrypi/pico-examples/tree/master/uart/hello_uart)를 빌드해 `hello_uart.hex`를 `apps/demo`에 복사한 뒤 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

- UART0에 쓴 데이터를 콘솔에 출력한다.
- 포트 3333에 GDB 서버를 연다.
- `--image`로 다른 hex 또는 UF2 파일을 지정한다.
- `--expect-text <문자열>`은 UART0 출력의 한 줄에서 문자열을 찾는다. `--expect-count <n>`(기본값 1)번 찾으면 `TEST PASSED.`를 출력한다. 그 뒤 종료 코드 0으로 끝난다. 못 찾으면 종료하지 않으므로 `timeout`과 함께 쓴다.
- `--wake-gpio <n>`은 칩이 dormant에 있는 동안 GPIO n 입력을 올려 깨운다(`sleep_goto_dormant_until_edge_high`용). 사용 예는 [Pico dormant CI](.github/workflows/ci-pico-dormant.yml)에 있다.

```sh
pnpm start --image ./my-pico-project.uf2
```

### MicroPython

[RPI_PICO-20230426-v1.20.0.uf2](https://micropython.org/resources/firmware/RPI_PICO-20230426-v1.20.0.uf2)를 받아 `apps/demo`에 두고 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start:micropython
```

- USB CDC로 MicroPython REPL에 연결한다. Ctrl+X로 끝낸다.
- `--image=my_image.uf2`로 다른 UF2를 적재한다.
- `--gdb`를 주면 포트 3333에 GDB 서버를 연다.
- `--expect-text <문자열>`을 주면 시리얼 출력의 한 줄에서 문자열을 찾는다. 찾으면 `TEST PASSED.`를 출력하고 종료 코드 0으로 끝난다. 찾지 못하면 종료하지 않으므로 `timeout`과 함께 쓴다. 사용 예는 [MicroPython CI](.github/workflows/ci-micropython.yml)에 있다.

#### 파일시스템

`apps/demo`에 [LittleFS](https://github.com/littlefs-project/littlefs) 이미지 `littlefs.img`가 있으면 데모가 플래시에 적재한다. 이미지 안의 `main.py`가 부팅 후 실행된다.

[littlefs-python](https://pypi.org/project/littlefs-python/)으로 이미지를 만든다. 저장소의 [`apps/demo/test/mklittlefs.py`](apps/demo/test/mklittlefs.py)도 같은 설정을 쓰고, 첫 번째 인자 파일을 `main.py`로 넣는다. 설치 조건과 명령은 [MicroPython 통합 테스트](docs/agents/testing.md#micropython-통합-테스트)에 있다.

```python
from littlefs import LittleFS
files = ['your.py', 'files.py', 'here.py', 'main.py']
output_image = 'output/littlefs.img'  # apps/demo에 복사하거나 심볼릭 링크로 둔다.
lfs = LittleFS(block_size=4096, block_count=352, prog_size=256)
for filename in files:
    with open(filename, 'rb') as src_file, lfs.open(filename, 'w') as lfs_file:
        lfs_file.write(src_file.read())
with open(output_image, 'wb') as fh:
    fh.write(lfs.context.buffer)
```

- 다른 생성 도구: [littlefs-wasm](https://github.com/wokwi/littlefs-wasm), [littlefs 관련 프로젝트](https://github.com/littlefs-project/littlefs#related-projects).
- 펌웨어는 파일시스템에 쓸 수 있다. SSI가 flash 명령(WREN, WRDI, RDSR, page program, erase)을 처리하고 쓰기·지우기는 바로 끝난다. 쓴 내용은 XIP 읽기에 보인다. 에뮬레이터를 종료하면 flash 내용은 사라진다.
- bootrom을 건너뛰고 `0x10000000`부터 시작하면 `rp2040.bootFromFlash()`로 시작한다. 이 메서드가 RESETS에서 TIMER·IO_QSPI·PADS_QSPI의 리셋을 풀고, IO_QSPI `GPIO_QSPI_SS_CTRL`의 FUNCSEL을 0으로, SSI `SER`를 1로 쓴다. 이 설정이 없으면 flash가 SSI 명령을 받지 못한다. 데모도 이 메서드로 시작한다.

### CircuitPython

[adafruit-circuitpython-raspberry_pi_pico-en_US-8.0.2.uf2](https://adafruit-circuit-python.s3.amazonaws.com/bin/raspberry_pi_pico/en_US/adafruit-circuitpython-raspberry_pi_pico-en_US-8.0.2.uf2)를 받아 `apps/demo`에 두고 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start:circuitpython
```

Ctrl+X, `--image`, `--gdb`는 MicroPython 데모와 같다.

#### 파일시스템

`apps/demo`에 FAT12 이미지 `fat12.img`가 있으면 데모가 플래시에 적재한다. Linux에서는 `truncate`와 `mkfs.vfat`으로 만든다.

```sh
truncate fat12.img -s 1M
mkfs.vfat -F12 -S512 fat12.img
```

이미지를 마운트해 파일을 넣는다.

```sh
mkdir fat12
sudo mount -o loop fat12.img fat12/
sudo cp code.py fat12/
sudo umount fat12/
```

MicroPython과 같은 이유로 펌웨어는 이 파일시스템에 쓸 수 없다.

### Kaluma

[Kaluma](https://github.com/kaluma-project/kaluma)는 RP2040용 JavaScript 런타임이다. RP2040 Pico용 UF2 [kaluma-rp2-pico-1.2.1.uf2](https://github.com/kaluma-project/kaluma/releases/download/1.2.1/kaluma-rp2-pico-1.2.1.uf2)를 받아 `apps/demo/kaluma.uf2`로 두고 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm build
timeout 30 pnpm test:kaluma
```

- USB CDC REPL에 JavaScript 명령을 보내 REPL 평가, `setTimeout`, LittleFS 쓰기·읽기 결과를 확인한다.
- 모두 확인하면 `KALUMA TEST PASSED.`를 출력하고 종료 코드 0으로 끝난다. 오류 줄을 받으면 종료 코드 1로 끝난다.
- `--image <경로>`로 다른 UF2를 적재한다.
- REPL에 직접 연결하려면 `pnpm start:circuitpython --image kaluma.uf2`를 쓴다. Ctrl+X로 끝낸다.
- `start:micropython`은 `littlefs.img`가 있으면 `0x100a0000`에 적재한다. 이 주소는 Kaluma가 펌웨어용으로 예약한 영역(`0x100fc000` 미만) 안이다.

### zeptoforth

[zeptoforth](https://github.com/tabemann/zeptoforth)는 RP2040용 Forth 런타임이다. 릴리스 [zeptoforth-1.17.2.2.tar.gz](https://github.com/tabemann/zeptoforth/releases/download/v1.17.2.2/zeptoforth-1.17.2.2.tar.gz)에서 `bin/1.17.2.2/rp2040/zeptoforth_kernel-1.17.2.2.uf2`를 꺼내 `apps/demo/zeptoforth_kernel.uf2`로 두고 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm build
timeout 30 pnpm test:zeptoforth
```

- UART0 REPL에 Forth 명령을 보내 평가, RAM 컴파일, flash 컴파일, `reboot` 뒤 flash에 남은 정의를 확인한다.
- 모두 확인하면 `ZEPTOFORTH TEST PASSED.`를 출력하고 종료 코드 0으로 끝난다. 오류 줄을 받으면 종료 코드 1로 끝난다.
- `--image <경로>`로 다른 UF2를 적재한다.
- `reboot`는 watchdog 만료로 칩을 리셋한다. 라이브러리의 기본 `onWatchdogTrigger`가 `RP2040.reset()`을 부른다.

### mcujs

[mcujs](https://github.com/mcu-js/mcujs)는 JerryScript 기반 RP2040용 JavaScript 런타임이다. RP2040 Pico용 UF2 [mcujs-0.1.0-pico.uf2](https://github.com/mcu-js/mcujs/releases/download/v0.1.0/mcujs-0.1.0-pico.uf2)를 받아 `apps/demo/mcujs.uf2`로 두고 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm build
timeout 30 pnpm test:mcujs
```

- USB CDC REPL에 JavaScript 명령을 보내 REPL 평가, `setTimeout`, GPIO25 출력, FAT 파일 쓰기·읽기를 확인한다.
- 마지막으로 `/index.js`를 쓰고 `.usbreset`으로 재부팅한다. 다시 부팅한 펌웨어가 `index.js`를 실행하는지 확인한다.
- 모두 확인하면 `MCUJS TEST PASSED.`를 출력하고 종료 코드 0으로 끝난다. 오류 줄을 받으면 종료 코드 1로 끝난다.
- `--image <경로>`로 다른 UF2를 적재한다.

### PicoRuby

[PicoRuby](https://github.com/picoruby/picoruby)의 R2P2는 RP2040용 Ruby 셸이다. 릴리스 4.0.5의 [R2P2-FEMTORUBY-4.0.5-PICO-20260929-604666ec.uf2.gz](https://github.com/picoruby/picoruby/releases/download/4.0.5/R2P2-FEMTORUBY-4.0.5-PICO-20260929-604666ec.uf2.gz)를 받아 압축을 풀고 `apps/demo/picoruby.uf2`로 두고 실행한다.

```sh
pnpm install --frozen-lockfile
pnpm build
timeout 60 pnpm test:picoruby
```

- 펌웨어는 USB CDC를 3개 노출한다. 셸이 있는 첫 CDC로 명령을 보낸다.
- `irb`에서 Ruby 평가, `sleep_ms`, GPIO25 출력, LittleFS 파일 쓰기·읽기를 확인한다.
- `Watchdog.reboot(10)`으로 재부팅한 뒤 셸의 `cat`으로 flash에 남은 파일을, `Watchdog.caused_reboot?`로 리셋 원인을 확인한다.
- 모두 확인하면 `PICORUBY TEST PASSED.`를 출력하고 종료 코드 0으로 끝난다. 오류 줄을 받으면 종료 코드 1로 끝난다.
- `--image <경로>`로 다른 UF2를 적재한다.

## 온라인 예제

Wokwi 시뮬레이터에서 바로 실행할 수 있다.

- [Raspberry Pi Pico Traffic Light](https://wokwi.com/arduino/projects/297322571959894536)
- [LCD1602 Hello World](https://wokwi.com/arduino/projects/297323005822894602)
- [MicroPython Blink](https://wokwi.com/arduino/projects/300504213470839309)
- [MicroPython 7-Segment Counter](https://wokwi.com/arduino/projects/300210834979684872)
- [Blink LEDs with RP2040js, from scratch](https://stackblitz.com/edit/rp2040js-blink?file=index.ts): StackBlitz에서 컴파일과 실행을 기다린다.

부품 설명은 [wokwi-pi-pico 문서](https://docs.wokwi.com/parts/wokwi-pi-pico)와 [Pi Pico MicroPython 가이드](https://docs.wokwi.com/guides/micropython)에 있다.

## 저장소 구조

| 경로                | 내용                                                 |
| ------------------- | ---------------------------------------------------- |
| `packages/rp2040js` | npm에 게시하는 라이브러리 `@cp949/rp2040js`와 테스트 |
| `apps/demo`         | 라이브러리의 빌드 결과를 쓰는 비공개 Node CLI 데모   |
| `scripts`           | 배포 tarball 검사 스크립트                           |
| `docs/adr`          | 되돌리기 비싼 결정과 근거                            |

## 개발

```sh
pnpm install --frozen-lockfile
pnpm verify
```

명령 목록은 [AGENTS.md](AGENTS.md#명령)에, 기여 절차는 [CONTRIBUTING.md](CONTRIBUTING.md)에, 배포는 [배포 문서](docs/release.md)에 있다.

## 더 알아보기

- [라이브 코딩 스트림 재생 목록](https://www.youtube.com/playlist?list=PLLomdjsHtJTxT-vdJHwa3z62dFXZnzYBm)
- [Hackaday 프로젝트 페이지](https://hackaday.io/project/177082-raspberry-pi-pico-emulator)

## 라이선스

MIT. 저작권 표시는 [LICENSE](LICENSE)에 있다.

## 원본 프로젝트

- [wokwi/rp2040js](https://github.com/wokwi/rp2040js)
- [Wokwi](https://wokwi.com)
