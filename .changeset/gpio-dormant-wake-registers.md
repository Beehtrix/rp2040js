---
'@cp949/rp2040js': patch
---

GPIO 에지 검출을 데이터시트 §2.19.3에 맞추고 IO_BANK0 `DORMANT_WAKE_INTE·INTF·INTS`를 추가한다(이슈 #15).

- 수정: `GPIOPin.setInputValue()`는 입력 레벨이 실제로 바뀔 때만 `INTR`의 EDGE_HIGH·EDGE_LOW를 켠다. 이전에는 같은 값을 다시 입력해도 켜졌고, high를 다시 입력하면 지운 EDGE_HIGH가 되살아났다. 레벨 비트는 입력마다 현재 값을 따른다.
- 수정: 리셋 직후 `INTR`의 LEVEL_LOW가 켜져 있다. 핀은 low로 시작하는데 이전에는 첫 `setInputValue()` 전까지 꺼져 있었다.
- 추가: `DORMANT_WAKE_INTE0~3`(0x160), `INTF0~3`(0x170), `INTS0~3`(0x180)이다. `INTS = (INTR & INTE) | INTF`이며 `INTR`은 proc0와 공유한다. proc0 INTE·INTF와 dormant_wake INTE·INTF는 서로 독립이다. dormant 깨우기 연결은 같은 릴리스의 dormant 깨우기 항목이 맡는다.
- 가정: 에지가 비교하는 입력은 핀 입력과 입력 enable(pad IE)을 합친 레벨이다. 입력 enable이 바뀌어 레벨이 바뀌면 에지가 켜진다. 기존 레벨 계산을 그대로 쓴다.
