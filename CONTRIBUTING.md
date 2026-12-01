# rp2040js 기여

이슈 등록 기준은 [GitHub Issues 지침](docs/agents/issue-tracker.md)을 따른다. 새 기능은 구현 전에 문제와 완료 조건을 이슈로 공유한다.

## 설치와 검증

명령의 동작은 [AGENTS.md의 명령](AGENTS.md#명령)에 있다.

1. 의존성을 설치한다. Node와 pnpm 버전 조건은 루트 `package.json`의 `engines`와 `packageManager`에 있다.

   ```sh
   pnpm install --frozen-lockfile
   ```

2. 변경을 검증한다.

   ```sh
   pnpm verify
   ```

3. 공개 진입점, 빌드 설정, 배포 파일을 바꿨으면 패키지 소비 검사를 실행한다.

   ```sh
   pnpm check:package
   ```

4. 데모, 플래시 이미지 적재, USB CDC, 실행 루프를 바꿨으면 [MicroPython 통합 테스트](docs/agents/testing.md#micropython-통합-테스트)를 실행한다.

- 커밋하면 husky의 pre-commit 훅이 스테이징한 파일에 Oxlint와 Oxfmt를 실행한다.
- 에디터 권장 설정은 [.vscode/extensions.json](.vscode/extensions.json)에 있다.

## 변경 기록

사용자에게 보이는 변경은 `pnpm changeset`으로 `.changeset/`에 기록한다.

- 버그 수정은 patch, 호환되는 기능은 minor, 호환성을 깨는 변경은 major로 기록한다.
- changeset 대상 패키지 이름은 `@cp949/rp2040js`다.
- 본문에는 사용자가 관찰하는 동작 변화를 쓴다. 깨지는 변경은 옮기는 방법을 함께 쓴다.
- 개발 도구와 테스트만 바꾼 변경은 기록하지 않는다. 산출물(`dist`)이 바뀌는지 확인해 판단한다.
- `pnpm changeset status`는 적용될 버전을 보여준다.
- 버전 적용과 게시는 [배포 문서](docs/release.md)를 따른다.

## 변경 제출

- [테스트 지침](docs/agents/testing.md)에 따라 보호할 동작과 검증 범위를 정한다.
- 공개 API나 동작을 바꾸면 [패키지 README](packages/rp2040js/README.md)와 변경 기록을 맞춘다.
- 변경은 MIT 라이선스와 호환되어야 한다. 외부 기여물의 출처와 라이선스를 보존한다.
- 커밋 메시지는 한국어 Conventional Commits 형식이다. 예: `fix(adc): 라운드로빈 채널 마스크 수정`.
