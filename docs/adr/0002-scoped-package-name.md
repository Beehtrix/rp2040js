# ADR-0002. npm 패키지 이름 `@cp949/rp2040js`

이 저장소는 `wokwi/rp2040js`의 포크다. npm의 `rp2040js` 이름은 원본 유지보수자가 게시한다. 이 저장소의 라이브러리는 `@cp949/rp2040js`로 게시한다.

## 근거

- 원본과 같은 이름으로는 게시할 수 없다.
- scope 이름은 게시 계정이 소유한다. 다른 이름과 충돌하지 않는다.
- 이름에 `rp2040js`를 남겨 원본과의 관계를 드러낸다.

## 결과

- 사용자는 `rp2040js` 대신 `@cp949/rp2040js`를 설치하고 import한다. 공개 API와 진입점 서브패스(`.`, `./gdb-tcp-server`)는 원본과 같다.
- 버전은 포크 시점의 원본 `1.4.3`에서 이어 간다. 첫 게시 버전은 쌓인 changeset을 적용한 버전이다.
- `publishConfig.access`를 `public`으로 둔다. scope 패키지의 기본 게시 범위는 비공개다.
- `author`는 원 저작자를 유지한다. `repository`·`homepage`·`bugs`는 `cp949/rp2040js`를 가리킨다.
