---
'@cp949/rp2040js': patch
---

XOSC가 `CTRL.FREQ_RANGE`와 `DORMANT`의 잘못된 값 쓰기에서도 `STATUS.BADWRITE`를 켜도록 고친다(이슈 #12).

- 수정: `FREQ_RANGE`가 0이 아니면서 0xAA0~0xAA3이 아닌 값이면 `BADWRITE`를 켠다. `DORMANT`는 0x636f6d61("coma")과 0x77616b65("wake") 외의 값이면 켠다. 데이터시트 표 261은 `CTRL_ENABLE`·`CTRL_FREQ_RANGE`·`COMA`의 잘못된 값에서 켠다고 쓴다.
- 판정 값: 원자적 쓰기(XOR·SET·CLR 별칭)는 읽은 값과 쓴 값을 합친 결과로 판정한다. 기존 `ENABLE` 검사와 같다.
- 변경 없음: 유효값 쓰기, `ENABLE` 검사, 잘못된 값의 저장, dormant 상태 전이는 그대로다.
- 가정: `FREQ_RANGE`가 0이면 쓰지 않은 값으로 보고 `BADWRITE`를 켜지 않는다. 데이터시트상 근거는 없고 `ENABLE`이 0일 때 무시하는 기존 규칙과 맞춘 것이다. 0xAA1~0xAA3(RESERVED_1~3)은 표 260에 열거된 값이라 유효로 본다.
- 가정: 표 261의 "COMA"를 `DORMANT` 레지스터의 잘못된 쓰기로 해석한다. 원문에 명시는 없다.
- 구현하지 않음: 표 260의 "잘못된 `FREQ_RANGE`는 이전 값을 유지한다"와 표 262의 "잘못된 `DORMANT` 쓰기는 WAKE를 선택한다".
- 남는 동작: 잘못된 `FREQ_RANGE`는 그대로 저장된다. 사용자가 `BADWRITE`를 지운 뒤 `ENABLE`만 SET 별칭으로 써도 합친 값의 `FREQ_RANGE`가 여전히 잘못돼 `BADWRITE`가 다시 켜진다. `ENABLE`의 잘못된 값도 같다.
