---
'@cp949/rp2040js': patch
---

XOSC가 `CTRL.FREQ_RANGE`와 `DORMANT`의 잘못된 값 쓰기에서도 `STATUS.BADWRITE`를 켜도록 고친다(이슈 #12).

- 수정: `FREQ_RANGE`가 0xAA0~0xAA3이 아닌 값이면 `BADWRITE`를 켠다(0 포함). `DORMANT`는 0x636f6d61("coma")과 0x77616b65("wake") 외의 값이면 켠다. 데이터시트 표 261은 `CTRL_ENABLE`·`CTRL_FREQ_RANGE`·`COMA`의 잘못된 값에서 켠다고 쓴다.
- 판정 값: 원자적 쓰기(XOR·SET·CLR 별칭)는 읽은 값과 쓴 값을 합친 결과로 판정한다. 기존 `ENABLE` 검사와 같다.
- 가정: 표 261의 "COMA"를 `DORMANT` 레지스터의 잘못된 쓰기로 해석한다. 원문에 명시는 없다.
