---
'@cp949/rp2040js': patch
---

XOSC `CTRL`·`DORMANT`의 잘못된 값 처리와 `DORMANT` 리셋값을 데이터시트 표 260·262에 맞춘다(이슈 #13). 열거된 유효값이 아닌 값은 0을 포함해 모두 잘못된 값으로 본다. 이 변경은 이슈 #12 changeset의 "FREQ_RANGE 0은 쓰지 않은 값", "잘못된 값은 저장됨", "dormant 상태는 그대로"를 대체한다.

- `CTRL.ENABLE`: 0xd1e(DISABLE)·0xfab(ENABLE)이 아닌 값을 쓰면 `STATUS.BADWRITE`를 켜고 발진기를 켠다(표 260). 이전에는 BADWRITE만 켜고 발진기 상태는 그대로였다. dormant 중에는 `ENABLED`·`STABLE`을 켜지 않는다(유효한 ENABLE 쓰기와 같은 기존 동작). `ENABLE`이 0인 경우는 SDK 부팅마다 나오므로 경고 대신 debug 로그만 남긴다.
- `CTRL.FREQ_RANGE`: 0xAA0~0xAA3이 아닌 값을 쓰면 BADWRITE를 켜고 `CTRL[11:0]`은 이전 값을 유지한다(표 260). 이전에는 쓴 값을 그대로 저장했다. 그래서 BADWRITE를 지운 뒤 `ENABLE`을 SET 별칭으로만 써도 잘못된 FREQ_RANGE 때문에 BADWRITE가 다시 켜졌고, 이 경로가 사라진다.
- `DORMANT`: 리셋값이 0에서 WAKE(0x77616b65)로 바뀐다(표 262). coma(0x636f6d61)·wake가 아닌 값을 쓰면 BADWRITE를 켜고 WAKE를 쓴 것과 같게 처리한다. dormant가 풀리고 `ENABLED` 상태면 `STABLE`이 켜지며 읽기 값은 WAKE다.
- Pico SDK 초기화 순서(`ctrl = FREQ_RANGE` 뒤 `ENABLE`을 SET 별칭으로 쓰기)는 첫 쓰기의 `ENABLE` 0이 잘못된 값이라 BADWRITE를 켜고 발진기를 먼저 켠다. 순서를 마친 상태(`ENABLED`, `STABLE`, FREQ_RANGE 0xAA0)는 이전과 같다.
- 변경 없음: 유효한 ENABLE·DISABLE·coma·wake 쓰기, 원자적 쓰기를 읽은 값과 쓴 값을 합친 값으로 판정하는 규칙.
- 영향: 리셋 직후 `DORMANT`가 WAKE라서 이 상태에서 coma를 SET 별칭으로 쓰면 WAKE와 합친 값이 잘못돼 BADWRITE가 켜지고 WAKE가 선택된다. FREQ_RANGE를 쓰지 않고 `ENABLE`만 SET 별칭으로 쓰면 FREQ_RANGE가 0(잘못된 값)이라 BADWRITE가 켜진다.
- 가정:
  - 잘못된 ENABLE의 `CTRL` 저장 값은 쓴 값 그대로다. 표 260에 "유지"가 없다.
  - 잘못된 ENABLE이 켜는 방식은 0xfab 쓰기와 같다.
  - FREQ_RANGE 이전 값 유지는 `CTRL` 읽기 값에도 적용한다. 표는 실제 값을 `STATUS.FREQ_RANGE`로 읽는다고 쓰지만 그 필드는 "항상 0"이라 읽기 값 해석이 모호하다.
  - FREQ_RANGE 리셋값은 표에 없어 0을 유지한다.
  - 잘못된 DORMANT 쓰기 뒤 읽기 값은 WAKE다.
  - 표 261의 "COMA"는 DORMANT 레지스터의 잘못된 쓰기로 해석한다.
  - SDK 순서의 첫 쓰기가 실물에서 BADWRITE를 켜는지는 확인하지 못했다.
- 남는 동작: `ENABLE` 필드는 잘못된 값이어도 쓴 값 그대로 저장된다. BADWRITE를 지운 뒤 `ENABLE`을 SET 별칭으로 쓰면 합친 값이 잘못돼 BADWRITE가 다시 켜질 수 있다. 이 경로는 테스트로 고정하지 않았다.
