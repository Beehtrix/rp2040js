# rp2040js 하드웨어 정확도 검토

rp2040js 1.4.3에서 Raspberry Pi Pico용 MicroPython UF2를 올리고 USB CDC를 통해 Python 코드를 실행했다. 데이터시트 항목을 확인한 14개 검사(구성 개수 2개, 레지스터·실행 동작 12개)에서는 3개가 일치했고 11개가 달랐다. 일치한 3개 중 2개는 구성 개수다. 구현에는 CPU 코어 1개만 있고, PIO 실행은 가상 시계와 연결되어 있지 않다. **듀얼코어, PIO 상태 머신의 독립 실행, 클럭에 의존하는 타이밍을 확인하려면 실보드 검증이 필요하다.**

본문은 커밋 `a4068f7` 기준 기록이다. 이후 수정과 재검증 결과는 [후속 수정](#후속-수정) 절에 있다.

## 검토 기준

- 코드 기준 커밋은 `a4068f7b65aafd313a9bf41c1256252f7a0df0c6`이다.
- Raspberry Pi RP2040 Datasheet Release 13, 빌드 날짜 2026-11-19, 빌드 ID `4c5ccacb2c2f`를 사용했다. PDF는 615쪽이다. 표의 페이지 번호는 문서에 인쇄된 번호이며, PDF 쪽 번호는 인쇄 번호에 1을 더한 값이다. [공식 데이터시트](https://pip-assets.raspberrypi.com/categories/814-rp2040/documents/RP-008371-DS-2-rp2040-datasheet.pdf)
- 내려받은 PDF의 SHA-256은 `a4c31537d6052d2b83a12c0d550b1e0a172ca12a342d3dee40d8d03416028b4d`이다. PDF와 검사 스크립트는 `/home/jjfive/Downloads/rp2040js-hardware-audit-a4068f7/`에 있다. 2026-12-01에 위 URL에서 다시 받은 파일도 같은 해시였다. 아래 표의 `datasheets.raspberrypi.com` 링크는 리다이렉트로 같은 파일에 도달한다.
- 프로브는 초기 상태가 서로 독립적인 에뮬레이터 인스턴스에서 실행했다. 재현이 가능한 주소·레지스터·동작을 골라 확인했다. 3/14는 이 표본의 결과다. 칩 전체 정확도 백분율을 추정할 근거는 없다.
- 프로브 중 2개는 하드웨어 사건을 에뮬레이터 API로 주입한다. ADC 변환 오류는 `adc.completeADCRead`, USB 장치 연결과 분리는 `usbCtrl.connectDevice`·`disconnectDevice`를 사용한다.

## 런타임에서 확인한 사양 차이 11건

| 영역                       | 사양과 재현 결과                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 사용 시 영향                                                                                                                                                                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SRAM 뱅크 별칭             | `0x20000010`에 쓴 값은 뱅크 0의 별칭 `0x21000004`에서 읽혀야 한다. 구현은 `0xffffffff`를 반환했다. [§2.6.2, 122–123쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=123) · [주소 처리](../src/rp2040.ts#L215)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | SRAM 뱅크를 주소로 지정하는 링커 스크립트나 펌웨어가 잘못 동작한다.                                                                                                                                                                                           |
| Boot ROM 쓰기              | ROM 쓰기는 무시되어야 한다. 주소 `0x8`의 `0x11223344`가 `writeUint32` 호출로 `0x55667788`이 됐다. 16·8비트 쓰기도 같은 경로를 거친다. [§2.6.1, 122쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=123) · [ROM 쓰기 경로](../src/rp2040.ts#L339)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | ROM 영역에 대한 잘못된 쓰기를 에뮬레이터에서 감지하기 어렵다.                                                                                                                                                                                                 |
| 클럭 `*_DIV` 읽기          | `CLK_REF_DIV`의 `INT`는 비트 9:8이다. `0x200`을 쓴 뒤 읽으면 `0x200`이어야 한다. 구현은 `& 0x30`으로 읽어 `0`을 반환했다. 리셋 직후에도 `0x100` 대신 `0`이 읽혔다. 같은 마스크가 `CLK_ADC_DIV`(INT 9:8)와 `CLK_RTC_DIV`(INT 31:8, FRAC 7:0)에도 있어 각각 `0x200`, `0x12345`를 쓴 뒤 `0`이 읽혔다. 분주 주파수 계산은 올바른 비트 `0x300`을 사용한다. [표 222, 196쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=197) · [표 233, 200쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=201) · [표 236, 201쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=202) · [REF 읽기](../src/peripherals/clocks.ts#L205) · [ADC·RTC 읽기](../src/peripherals/clocks.ts#L229) · [분주 계산](../src/peripherals/clocks.ts#L108) | 분주기 설정을 읽어 보존하거나 검증하는 코드가 잘못된 값을 받는다. 클럭 주파수 자체는 영향이 없다.                                                                                                                                                             |
| CPU 실행 시간              | `NOP`는 1사이클이다. `clk_sys=12 MHz`에서는 1사이클이 약 83.333 ns다. 프로브는 `CLK_REF_CTRL.SRC=XOSC`로 설정하고 clk_sys가 리셋 기본값인 clk_ref를 따르게 해 `clkSys=12000000`을 확인했다. `NOP` 1사이클(`core.cycles=1`) 실행 후 가상 시계는 8 ns 전진했다. `Simulator.execute()`가 125 MHz를 고정 적용한다. [표 82, 72–74쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=75) · [§2.15, 174쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=175) · [실행 루프](../src/simulator.ts#L20)                                                                                                                                                                                                                                                  | 클럭 변경 후 CPU 실행과 타이머·주변장치 이벤트 간 상대 시간이 틀어진다.                                                                                                                                                                                       |
| 타이머 `PAUSE`             | 12 µs에 정지하면 카운터가 12에 머물러야 한다. 알람은 카운터 하위 32비트와의 일치로 발생하므로 20 µs 알람은 정지 중에 발생하지 않는다고 해석했다. 구현에서는 카운터가 29까지 증가했고 알람도 발생했다. 소스에 `Unimplemented Timer Pause` 경고와 TODO가 있다. [표 561, 518쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=519) · [§4.6.3, 511쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=512) · [정지 플래그 처리](../src/peripherals/timer.ts#L144)                                                                                                                                                                                                                                                                                   | 타이머 정지 구간에도 카운터와 인터럽트가 진행한다.                                                                                                                                                                                                            |
| 타이머 `TIMELW/TIMEHW`     | `TIMELW=0x12345678`, `TIMEHW=5` 순으로 쓰면 카운터가 `5:0x12345678`이 되어야 한다. 구현에서는 `0:0`이 유지됐다. [표 549–550, 515–516쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=516) · [타이머 쓰기](../src/peripherals/timer.ts#L123)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | 카운터 값을 설정하는 코드가 실패한다. 데이터시트는 Pico SDK가 단조 증가를 가정한다는 이유로 이 쓰기를 권장하지 않으므로 일반 펌웨어에서의 영향은 제한적이다. [§4.6.2 Caution, 511쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=512) |
| ADC 채널 순환              | `AINSEL=0`, `RROBIN=0x06`에서 변환 시작 채널은 `0,1,2,1`이어야 한다. 구현에서는 `0,0,0,0`이었다. 순환 시 채널 쓰기에 `CS_AINSEL_SHIFT`(12)를 마스크로 사용한다. `CS.AINSEL`에 직접 쓰는 경로는 정상이다. [§4.9.2.3, 535쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=536) · [채널 설정](../src/peripherals/adc.ts#L151)                                                                                                                                                                                                                                                                                                                                                                                                                                         | 한 채널을 반복 측정해 다중 채널 샘플 순서가 틀어진다.                                                                                                                                                                                                         |
| ADC FIFO                   | 현재 데이터시트는 8-entry FIFO로 기술한다. 변환 5회 후 `LEVEL=5, OVER=0`이어야 한다. 구현은 4칸을 할당해 `LEVEL=4, OVER=1`을 반환했다. 이전 판은 4칸으로 기술했다. 부록 D 개정 이력에는 이 변경이 기재되어 있지 않다. 정정 근거는 pico-feedback #357이다. 2023-10-31 Raspberry Pi 측 답변이 B0/B1/B2 모두 8단이며 문서 오류라고 밝혔고, 이슈는 2024-01-18 "Fixed in next docs release"로 종료됐다. [§4.9.2.4, 536쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=537) · [pico-feedback #357](https://github.com/raspberrypi/pico-feedback/issues/357) · [FIFO 할당](../src/peripherals/adc.ts#L98)                                                                                                                                                                | 5번째 샘플부터 유실된다.                                                                                                                                                                                                                                      |
| ADC `CS.ERR_STICKY`        | 해당 비트에 1을 쓰면 `ERR_STICKY`가 해제되고 `FCS.UNDER`는 유지되어야 한다. 구현은 `ERR_STICKY`를 유지하고 `FCS.UNDER`를 해제했다. 원인은 같은 비트 10을 `cs`가 아닌 `fcs`에서 지우는 코드다. [표 589, 540쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=541) · [표 591, 541쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=542) · [CS 쓰기](../src/peripherals/adc.ts#L276)                                                                                                                                                                                                                                                                                                                                                             | 변환 오류 처리 상태가 남고, 별도의 FIFO 오류 상태가 유실된다.                                                                                                                                                                                                 |
| PIO `CTRL.SM_ENABLE`       | `CTRL=1`이면 SM0만 명령 메모리의 `JMP 1`을 실행해야 한다. SM0–SM3의 PC가 모두 1로 바뀌었다. `CTRL=0`에서는 네 PC가 모두 0이었으므로 차이는 `enabled`를 확인하지 않는 실행 루프에서 나온다. [표 377, 356쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=357) · [PIO 실행 루프](../src/peripherals/pio.ts#L1199)                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 비활성 상태 머신도 실행되어 핀이나 FIFO에 영향을 줄 수 있다.                                                                                                                                                                                                  |
| USB 호스트 `HOST_CONN_DIS` | `SIE_STATUS`를 읽어도 인터럽트가 유지되고 `SIE_STATUS.SPEED`(WC)에 쓰면 해제되어야 한다. 구현에서는 읽으면 해제되고 쓰면 유지됐다. 읽기 해제는 소스 주석에 명시된 구현 선택이다. 쓰기 해제 마스크에는 `SPEED`가 없다. [표 439, 401쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=402) · [표 425, 391쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=392) · [상태 읽기](../src/peripherals/usb.ts#L314) · [쓰기 해제 마스크](../src/peripherals/usb.ts#L177)                                                                                                                                                                                                                                                                              | 연결과 분리 상태를 폴링하는 호스트 드라이버가 이벤트를 놓치거나 처리 후에도 인터럽트가 남을 수 있다.                                                                                                                                                          |

## 소스에서 추가로 확인한 범위

- RP2040에는 Cortex-M0+ 코어 2개가 있다. 구현은 `CortexM0Core` 1개를 생성하고 `SIO.CPUID`에 0을 반환한다. SIO에는 코어 간 FIFO 레지스터 `FIFO_ST`·`FIFO_WR`·`FIFO_RD`의 정의와 처리가 없다. Core 1에서 실행하는 코드나 코어 간 협업 검증에 필요한 실행 경로가 없다. [§2.3, 26쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=27) · [§2.3.1.1 CPUID, 28쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=29) · [§2.3.1.4 FIFO, 30쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=31) · [코어 생성](../src/rp2040.ts#L63) · [SIO CPUID](../src/sio.ts#L153)
- PIO 실행 루프는 `setTimeout`으로 1000스텝씩 실행되며 가상 시계를 진행하지 않는다. `CTRL=1` 쓰기 직후 동기 실행된 스텝 동안 `clock.nanos`는 0이었다. 따라서 clk_sys 기준의 PIO 실행 속도와 CPU·타이머 대비 상대 시간이 정의되지 않는다. 이에 더해 `CLKDIV_RESTART`는 경고만 출력하고, `SMx_CLKDIV`의 정수와 소수 값은 저장되지만 실행 주기에 적용되지 않는다. [표 377, 356쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=357) · [분주기 설정](../src/peripherals/pio.ts#L806) · [재시작](../src/peripherals/pio.ts#L853) · [실행 루프](../src/peripherals/pio.ts#L1206)
- 구현의 DMA 채널 수 12개와 PWM 슬라이스 수 8개는 사양과 일치한다. 이 확인 범위는 개수다. [DMA §2.5, 94쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=95) · [DMA 채널](../src/peripherals/dma.ts#L363) · [PWM §4.5.1, 497쪽](https://datasheets.raspberrypi.com/rp2040/rp2040-datasheet.pdf#page=498) · [PWM 슬라이스](../src/peripherals/pwm.ts#L272)

## 검증 결과와 재현

| 검증                         | 결과                                                                                                                                                                                                                                                               |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run build`              | 종료 코드 0                                                                                                                                                                                                                                                        |
| `npm test`                   | 14개 테스트 파일, 332개 통과, 실패 0개                                                                                                                                                                                                                             |
| 데이터시트 프로브            | 14개 중 3개 일치, 11개 불일치. 메모리 크기, GPIO·PIO 구성 수, 기본 타이머 알람 발생과 해제가 일치했다.                                                                                                                                                             |
| 보조 검사                    | 클럭 `*_DIV` 3건과 PIO 가상 시계 1건 모두 위 서술대로 사양과 달랐다. 아래 스크립트로 재현한다.                                                                                                                                                                     |
| 공식 MicroPython v1.20.0 UF2 | USB CDC REPL에서 `print("RP2040JS_" + str(6 * 7))`을 실행해 `RP2040JS_42`를 확인했다. 성공 1회. 초기에는 시작 배너를 기다렸으나 프롬프트만 출력되어 시간 초과 1회가 발생했다. [공식 UF2](https://micropython.org/resources/firmware/RPI_PICO-20230426-v1.20.0.uf2) |
| 독립 재실행 (2026-12-01)     | 고정 커밋의 별도 복사본에서 빌드, 테스트, 프로브, 보조 검사, MicroPython `--expect-text RP2040JS_42`를 다시 실행했다. 결과는 위 표와 같았고 MicroPython은 `TEST PASSED` 1회였다. 실패한 실행은 없었다.                                                             |

저장소 루트에서 실행한다. 검사 스크립트는 불일치가 있으면 종료 코드 1을 반환한다.

```sh
npm ci --ignore-scripts
npm run build
npm test
node /home/jjfive/Downloads/rp2040js-hardware-audit-a4068f7/probe.mjs
```

보조 검사는 빌드 후 저장소 루트에서 실행한다. 각 줄의 `expected`가 사양 값이다.

```sh
node --input-type=module <<'EOF'
const { Simulator } = await import('./dist/esm/index.js');
const sim = () => new Simulator().rp2040;
const hex = (n) => '0x' + n.toString(16);
let rp = sim();
console.log('CLK_REF_DIV reset', hex(rp.readUint32(0x40008034)), 'expected 0x100');
rp.writeUint32(0x40008064, 0x200);
console.log('CLK_ADC_DIV', hex(rp.readUint32(0x40008064)), 'expected 0x200');
rp.writeUint32(0x40008070, 0x12345);
console.log('CLK_RTC_DIV', hex(rp.readUint32(0x40008070)), 'expected 0x12345');
rp = sim();
rp.writeUint32(0x50200048, 1); // JMP 1
rp.writeUint32(0x5020004c, 1); // JMP 1
rp.writeUint32(0x50200000, 1);
console.log('PIO SM0 PC', rp.readUint32(0x502000d4), 'virtual ns', rp.clock.nanos, 'expected PC 1 after nonzero ns');
rp.pio[0].stop();
EOF
```

MicroPython 데모는 PC를 플래시 시작 주소 `0x10000000`에 직접 설정한다. 이 경로에서 확인한 범위는 해당 UF2의 실행과 USB CDC 입출력이다. [데모 진입점](../demo/micropython-run.ts#L93)

실보드 대조와 ARMv6-M 전체 명령어 검증은 미실행이다. Pico SDK·Arduino·CircuitPython의 펌웨어 실행, DMA·UART·SPI·I²C의 전체 레지스터 대조, SIO 코어 간 FIFO의 런타임 검사, USB 전기 신호와 아날로그 특성 검증도 미실행이다.

## 후속 수정

`fix/hardware-audit` 브랜치에서 위 11건 중 10건을 수정했다. 각 수정은 실패하는 테스트를 먼저 추가한 뒤 구현했다. 커밋 해시는 이 브랜치 기준이다.

| 항목                       | 커밋      | 상태                                                                                                                                                                                        |
| -------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SRAM 뱅크 별칭             | `4a0fb48` | 해결. `0x21000000`–`0x2103FFFF`를 표 154의 스트라이프 배치로 변환한다. 8·16비트 접근과 명령 페치도 같은 경로를 쓴다.                                                                        |
| Boot ROM 쓰기              | `0798121` | 해결. 쓰기를 무시한다. ROM 내용은 `loadBootrom()`으로만 바뀐다. GDB `M` 패킷으로 ROM에 쓴 값도 반영되지 않는다.                                                                             |
| 클럭 `*_DIV` 읽기          | `8cf9df5` | 해결. REF·ADC는 `INT` 9:8, RTC는 32비트 전체를 읽는다.                                                                                                                                      |
| CPU 실행 시간              | `a9ec89d` | 해결. `Simulator.execute()`가 반복마다 `rp2040.clkSys`로 사이클 시간을 계산한다. 리셋 직후 clk_sys 기본값은 125 MHz로 남아 있다. 실제 칩은 ROSC(약 6.5 MHz)로 시작한다.                     |
| 타이머 `PAUSE`             | `5b24b3a` | 해결. 정지 중 카운터와 알람이 멈춘다.                                                                                                                                                       |
| 타이머 `TIMELW/TIMEHW`     | `5b24b3a` | 해결. `TIMELW` 값을 보관하고 `TIMEHW` 쓰기에서 64비트 카운터를 설정한다.                                                                                                                    |
| ADC 채널 순환              | `7ec2aaf` | 해결.                                                                                                                                                                                       |
| ADC FIFO                   | `7ec2aaf` | 해결. 8칸으로 할당한다.                                                                                                                                                                     |
| ADC `CS.ERR_STICKY`        | `7ec2aaf` | 해결. `cs`의 비트를 지우고 `FCS.UNDER`는 유지한다.                                                                                                                                          |
| PIO `CTRL.SM_ENABLE`       | `e704ada` | 해결. 활성 상태 머신만 실행한다.                                                                                                                                                            |
| USB 호스트 `HOST_CONN_DIS` | `3b6eeea` | 일부 해결. `SIE_STATUS.SPEED` 쓰기로 인터럽트가 해제된다. `SPEED` 값 자체는 유지한다. TinyUSB 호스트가 해제 후 다시 읽기 때문이다. `SIE_STATUS` 읽기 시 해제는 기존 구현 선택이라 유지했다. |

테스트 도구인 `MockClock.advance()`가 현재 시각을 한 번 더 더하던 문제도 `2de7ecf`에서 수정했다.

소스에서 추가로 확인한 범위의 단일 코어 구현, PIO 가상 시계 미연동, `SMx_CLKDIV` 미적용은 바뀌지 않았다.

### 재검증 (커밋 `a9ec89d`, 2026-12-01)

| 검증                         | 결과                                                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `npx vitest run`             | 18개 테스트 파일, 366개 통과, 실패 0개                                                                                        |
| `npx tsc --noEmit`           | 종료 코드 0                                                                                                                   |
| 데이터시트 프로브            | 14개 중 13개 일치. 남은 불일치는 USB `SIE_STATUS` 읽기 시 해제 1건이다.                                                       |
| 보조 검사                    | 클럭 `*_DIV` 3건은 사양 값과 일치했다. PIO는 SM0 PC 1, 가상 시계 0 ns로 기존과 같다.                                          |
| 공식 MicroPython v1.20.0 UF2 | REPL에서 `RP2040JS_42`, `machine.freq()` 125000000, `time.sleep_ms(100)` 경과 101 ms를 확인했다. `TEST PASSED` 1회, 실패 0회. |

실보드 대조와 위 미실행 항목은 이번 재검증에서도 실행하지 않았다.
