---
'@cp949/rp2040js': patch
---

XOSC가 dormant 중 `CTRL`로 발진기를 켜는 쓰기를 `STATUS.ENABLED`에 반영하도록 고친다(이슈 #14).

- 수정: dormant 중 `ENABLE`(0xfab)이나 발진기를 켜는 잘못된 `ENABLE` 값(이슈 #13)을 쓰면 `ENABLED`가 켜진다. `STABLE`은 켜지지 않고, 이후 `DORMANT`에 WAKE(또는 잘못된 값)를 쓰면 `STABLE`이 켜진다. 이전에는 `ENABLED`가 켜지지 않아 WAKE 뒤에도 다음 `ENABLE` 쓰기 전까지 `STABLE`이 꺼져 있었다.
- 변경 없음: `DISABLE`은 dormant 중에도 `ENABLED`와 `STABLE`을 끈다. dormant가 아닐 때의 동작과 `DORMANT` 쓰기는 그대로다.
- 가정: dormant 중 `STATUS.ENABLED`는 enabled 그대로 읽는다. 표 261의 `ENABLED`는 "enabled but not necessarily running and stable"이고, dormant 중 0이 된다는 문장은 표 260·261·262에 없다. 표 262와 §2.16.5는 발진을 멈춘다고만 쓰고 `ENABLED` 값은 말하지 않는다.
