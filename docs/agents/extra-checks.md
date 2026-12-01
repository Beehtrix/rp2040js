# 추가 검증

단위 테스트 밖의 빌드 산출물, 패키지 소비자 경계, 데이터시트 대조를 다룬다. 테스트 작성 판단과 통합 테스트 절차는 [테스트 작성과 유지](./testing.md)를 따른다.

## dist 비교

빌드 도구, `tsconfig`, 의존성처럼 소스를 바꾸지 않는 변경은 `packages/rp2040js/dist`가 바뀌지 않는지 비교한다. 변경 전 커밋의 산출물을 저장소 밖에 복사해 둔다.

```sh
pnpm build
cp -a packages/rp2040js/dist "$BASELINE"
# 변경을 적용한 뒤
TURBO_FORCE=true pnpm build
diff -rq "$BASELINE" packages/rp2040js/dist
```

- `$BASELINE`은 저장소 밖의 빈 경로다.
- 출력이 있으면 파일마다 차이를 분류한다. 공개 동작이나 선언 파일(`.d.ts`)이 바뀌었으면 changeset 대상이다.
- `dist/cjs/package.json`은 `build-scripts/dist-package-json.js`가 만든다. 내용은 `{"type":"commonjs"}`이며 패키지 이름을 담지 않는다.

## tarball과 패키지 소비

```sh
pnpm build
pnpm check:package
```

`scripts/check-package.mjs`는 현재 `dist`를 `npm pack --ignore-scripts`로 묶어 격리한 디렉터리에 설치한다. 검사 항목은 다음과 같다.

- tarball에는 `LICENSE`, `README.md`, `package.json`, `dist`만 있다. `src`, `test-utils`, `debug`, `build-scripts`, `*.spec.*`는 없다.
- `main`, `module`, `typings`, `type`, `publishConfig.access`가 정한 값이다. `LICENSE`는 루트 파일과 같다.
- `exports`의 서브패스가 `.`과 `./gdb-tcp-server`이고, 모든 조건의 대상 파일이 tarball에 있다.
- 두 서브패스를 ESM `import`와 CommonJS `require`로 읽는다. 두 형식이 같은 이름을 내보내고, `RP2040`과 `Simulator`가 실행된다.
- `scripts/package-types-consumer.ts`를 `.mts`와 `.cts`로 복사해 `nodenext`로 타입 검사한다. `.mts`는 `dist/esm`, `.cts`는 `dist/cjs`의 선언 파일을 읽는다.

공개 서브패스를 바꾸면 `check-package.mjs`의 `subpaths`를 함께 고친다. 공개 타입을 추가하면 `package-types-consumer.ts`에 그 타입을 쓰는 코드를 추가한다. 이 파일은 `@cp949/rp2040js` 진입점에서만 import한다. CI는 `pnpm verify` 다음에 이 검사를 실행한다.

## 데이터시트 근거

레지스터·메모리·타이밍 동작을 데이터시트에 맞추거나 데이터시트와 다르게 둘 때 근거를 남긴다.

- 근거는 Raspberry Pi RP2040 Datasheet의 절·표 번호로 쓴다. 쪽 번호를 쓰면 문서에 인쇄된 번호를 쓴다.
- 소스 주석에는 절·표 번호와 동작 한 줄을 쓴다. 예: `// 데이터시트 §4.9.2.4: 결과 FIFO는 8칸이다`
- 커밋 본문에는 데이터시트 절·표 번호와 수정 전후의 관찰 결과를 쓴다.
- 데이터시트 판 사이에 내용이 다르면 근거가 된 판과 정정 출처를 함께 쓴다. `docs/rp2040-hardware-audit.md`의 ADC FIFO 항목이 예다.
- 여러 항목을 대조한 기록은 `docs/rp2040-hardware-audit.md`처럼 기준 커밋, 데이터시트 판, 재현 명령을 함께 남긴다.
