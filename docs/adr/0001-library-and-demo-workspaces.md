# ADR-0001. 라이브러리와 데모의 워크스페이스 분리

## 결정

- `packages/rp2040js`에 공개 npm 패키지와 CPU·주변장치 테스트를 둔다. 테스트 보조 코드(`test-utils`)와 `debug/gdbdiff.ts`도 이 패키지에 두되 배포하지 않는다.
- `apps/demo`는 비공개 Node CLI 실행기다. `workspace:*`로 `rp2040js`의 빌드 결과물을 소비한다.
- 루트에서 pnpm lockfile과 Turbo 작업 그래프를 관리한다.

## 근거

데모가 배포와 같은 패키지 진입점(`rp2040js`, `rp2040js/gdb-tcp-server`)으로 라이브러리를 시작해야 빌드 경계의 결함을 찾을 수 있다. 데모가 `src` 상대 경로를 가져오면 이 경계를 건너뛴다. MicroPython·Pico SDK 통합 테스트는 데모를 통해 실행되므로, 이 테스트도 배포 산출물을 검증한다.

## 계약

- CommonJS·ESM·타입 진입점을 유지한다.
- Turbo는 데모 작업보다 라이브러리 빌드를 앞에 둔다. 루트의 데모 실행 스크립트는 빌드를 포함하지 않으므로 먼저 `pnpm build`를 실행한다.
- 공개 진입점에 없는 값은 데모에 로컬로 둔다. 공개 API 변경은 별도 결정으로 다룬다.
