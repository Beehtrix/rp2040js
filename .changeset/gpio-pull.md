---
'@cp949/rp2040js': patch
---

외부에서 구동하지 않는 GPIO 핀이 pad pull 값과 핀 자신의 출력 값을 읽는다(데이터시트 §2.19.4, §2.19.4.1). 이전에는 `setInputValue()`로 넣은 값만 읽어서 풀업을 켠 핀도 0으로 읽혔다.

- 입력 값 결정 순서: 외부 구동(`setInputValue(true | false)`) → 핀 자신의 출력(OE가 켜졌고 pad OD가 꺼졌을 때) → pull → 직전 값 유지. 출력 중인 핀에는 pull이 적용되지 않는다. PUE와 PDE가 함께 켜진 bus keeper와 pull이 없는 핀은 직전 값을 유지한다.
- 추가: `setInputValue(null)`은 외부 구동을 푼다. 반환 타입과 `true`·`false` 동작은 그대로다.
- 수정: PADS의 PUE·PDE·OD만 바꿔도 INTR의 에지·레벨, `INFROMPAD`, PIO WAIT GPIO, PWM B 입력을 다시 계산한다. 이전에는 IE가 바뀔 때만 계산했다. 풀업만 켠 핀은 LEVEL_LOW가 아니라 LEVEL_HIGH를 낸다.
- 수정: 핀 출력(SIO·PIO·PWM)이 바뀌면 외부 구동이 없는 핀의 입력과 에지도 따라 바뀐다. `STATUS.INFROMPAD`는 IE를 적용하고 INOVER를 적용하기 전 pad 입력을 보인다. IE가 꺼진 핀은 0이다.
- 수정: QSPI SS처럼 리셋 직후 pull-up이 켜진 핀은 리셋 직후 high로 읽힌다.
- 가정: pull이 없고 외부 구동도 없는 핀은 floating이지만 값을 임의로 정할 수 없어 직전 값을 유지한다. 시뮬레이션이 입력을 한 번도 구동하지 않은 핀의 초기값은 low다.
