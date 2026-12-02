---
'@cp949/rp2040js': patch
---

`Timer32`의 prescaler를 바꿔도 카운터의 enable 상태가 바뀌지 않는다. 이전에는 prescaler를 쓸 때마다 바꾸기 전 prescaler가 0이 아니면 카운터를 켰다. 그래서 `EN`이 꺼진 PWM 슬라이스나 에지·B 게이트 모드 슬라이스의 `CHn_DIV`를 쓰면 카운터가 시간에 따라 흐르기 시작했다.

- 수정: prescaler setter가 enable을 건드리지 않는다. 켜고 끄는 일은 `enable` setter만 한다.
