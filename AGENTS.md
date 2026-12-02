## 저장소 개요

- `packages/rp2040js`는 npm에 `@cp949/rp2040js`로 배포하는 RP2040 에뮬레이터 라이브러리다. 패키지 이름의 근거는 [ADR-0002](docs/adr/0002-scoped-package-name.md)에 있다.
- `apps/demo`는 라이브러리를 패키지 진입점으로 소비하는 비공개 Node CLI 데모다. 워크스페이스 경계는 [ADR-0001](docs/adr/0001-library-and-demo-workspaces.md)을 따른다.
- `scripts`에는 배포 tarball을 검사하는 스크립트가 있다.
- 작업 문서에는 에이전트 도구 이름보다 실행할 동작과 판정 기준을 쓴다.

## 명령

저장소 루트에서 실행한다.

| 명령                                                 | 동작                                                                                                                                                                                 |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm install --frozen-lockfile`                     | lockfile 그대로 의존성을 설치한다.                                                                                                                                                   |
| `pnpm build`                                         | 라이브러리의 ESM·CommonJS 산출물을 `packages/rp2040js/dist`에 만든다.                                                                                                                |
| `pnpm verify`                                        | lint, 서식 검사, 타입 검사, 테스트, 빌드를 차례로 실행한다.                                                                                                                          |
| `pnpm test`                                          | 라이브러리의 Vitest 테스트를 실행한다.                                                                                                                                               |
| `pnpm lint`, `pnpm lint:fix`                         | Oxlint를 실행한다.                                                                                                                                                                   |
| `pnpm format`, `pnpm format:check`                   | Oxfmt를 실행한다.                                                                                                                                                                    |
| `pnpm check:package`                                 | 빌드한 `dist`로 tarball을 만들어 설치·진입점·타입을 검사한다.                                                                                                                        |
| `pnpm changeset`                                     | 변경 기록을 `.changeset/`에 추가한다.                                                                                                                                                |
| `pnpm start`                                         | 데모가 `hello_uart.hex` 또는 `--image`의 hex·UF2를 실행한다. UART0 출력을 콘솔에 쓰고 포트 3333에 GDB 서버를 연다. `--expect-text`·`--expect-count`·`--wake-gpio`는 README를 따른다. |
| `pnpm start:micropython`, `pnpm start:circuitpython` | 데모가 MicroPython·CircuitPython UF2를 실행하고 USB CDC REPL을 연결한다.                                                                                                             |
| `pnpm test:micropython-spi`                          | 데모가 MicroPython SPI 통합 테스트를 실행한다.                                                                                                                                       |
| `pnpm test:flash-write`                              | 데모가 bootrom의 flash 지우기·쓰기 함수를 직접 호출해 SSI flash 쓰기를 확인한다.                                                                                                     |
| `pnpm test:bootrom-boot`                             | 데모가 bootrom을 리셋부터 실행해 CHIP_RESET 검사, BOOTSEL 판정, 부트 2단계 진입을 확인한다.                                                                                          |
| `pnpm test:kaluma`                                   | 데모가 Kaluma UF2를 실행해 USB CDC REPL로 JavaScript 평가, 타이머, LittleFS 쓰기·읽기를 확인한다.                                                                                    |
| `pnpm test:mcujs`                                    | 데모가 mcujs UF2를 실행해 USB CDC REPL로 JavaScript 평가, 타이머, GPIO 출력, FAT 쓰기·읽기, watchdog 재부팅 뒤 `index.js` 실행을 확인한다.                                           |
| `pnpm test:picoruby`                                 | 데모가 R2P2 PicoRuby UF2를 실행해 USB CDC 셸·irb로 Ruby 평가, `sleep_ms`, GPIO 출력, LittleFS 쓰기·읽기, watchdog 재부팅 뒤 파일과 리셋 원인을 확인한다.                             |
| `pnpm test:zeptoforth`                               | 데모가 zeptoforth 커널 UF2를 실행해 UART0 REPL로 Forth 평가, RAM·flash 컴파일, watchdog 리셋 뒤 flash 정의를 확인한다.                                                               |
| `pnpm test:multicore`                                | 데모가 pico_multicore 검사 펌웨어를 bootrom부터 실행해 core1 기동, FIFO, lockout, spinlock, 코어별 나눗셈기, core1 재기동을 확인한다. 펌웨어 빌드는 테스트 지침을 따른다.            |
| `pnpm start:gdbdiff`                                 | 포트 3333(실물)과 3334(에뮬레이터)의 GDB 서버에 연결해 명령어마다 레지스터를 비교한다.                                                                                               |

- 데모 명령은 `apps/demo`를 작업 디렉터리로 실행한다. 기본 이미지, `--image`, `littlefs.img`, `fat12.img` 같은 상대 경로는 `apps/demo` 기준이다.
- 데모 명령은 라이브러리를 빌드하지 않는다. 라이브러리 소스를 바꾼 뒤에는 `pnpm build`를 먼저 실행한다.

## Agent skills

### Issue tracker

이슈는 `cp949/rp2040js` GitHub Issues에 둔다. [이슈 추적](docs/agents/issue-tracker.md)

### Triage labels

상태 라벨 5개와 `bug`·`enhancement` 분류를 쓴다. [분류 라벨](docs/agents/triage-labels.md)

### Domain docs

라이브러리와 데모가 한 RP2040 에뮬레이션 컨텍스트를 공유한다. [도메인 문서 규칙](docs/agents/domain.md)

## 주석·문서 작성

소스·테스트 주석과 문서는 [글쓰기 지침](docs/agents/writing-styles.md)을 따른다.

## 테스트 작성·유지

- 테스트의 작성·정리·TDD 기준과 통합 테스트 절차는 [테스트 지침](docs/agents/testing.md)을 따른다.
- dist 비교, 배포 tarball, 데이터시트 근거는 [추가 검증](docs/agents/extra-checks.md)을 따른다.

## 장기 설계

- 표준 용어는 루트 `GLOSSARY.md`에 둔다.
- 변경 비용이 큰 결정은 `docs/adr/`에 이유와 검증 방법을 둔다.
- 코드에서 파악하기 어려운 상태 전이·모듈 경계·호출 순서는 `docs/design/`에 현재 계약을 기록한다.
- 설계 근거 문서의 색인은 `DESIGN.md`다. 자명한 이름과 작업 이력은 코드와 Git 이력을 사용한다.

## 브랜치와 커밋

- 사용자가 워크플로 레인을 승인하면 `dev` 기반 임시 작업 브랜치에서 작업한다. 기준선과 통합 절차는 [공통 워크플로](docs/agents/workflow-shared.md)를 따른다.
- 작은 변경은 `dev`에서 직접 진행할 수 있다. 변경에 해당하는 파일만 커밋한다.
- `main` 커밋, `main` 병합, 원격 push, 태그, 배포는 해당 행동을 승인받은 경우에 실행한다.
- 기존 변경은 사용자 작업으로 간주하고 보존한다.

## 작업 레인

| 레인             | 적용 범위                              | 절차                                                |
| ---------------- | -------------------------------------- | --------------------------------------------------- |
| qq-workflow      | 독립 결과 하나와 DELTA 하나 규모       | [qq-workflow](docs/agents/qq-workflow.md)           |
| roadmap-workflow | 결과 단위(RD)를 나눠 검증할 더 큰 작업 | [roadmap-workflow](docs/agents/roadmap-workflow.md) |

- 사용자가 레인을 지정하면 그 절차와 템플릿을 따른다. 레인 지정 없이 워크플로를 요청하면 예상 변경 범위에 맞춰 선택한다.
- 작업 폴더는 `_works/<yyyyMMdd>-<seq>-<작업명>/`이다. 통합과 완료 기록을 마친 뒤 `_works/_completed/`로 옮긴다.
- 워크플로를 요청하지 않은 변경은 작업 레인을 만들지 않는다.
