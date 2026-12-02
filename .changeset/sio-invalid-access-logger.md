---
'@cp949/rp2040js': patch
---

구현하지 않은 SIO 주소를 읽거나 쓸 때 남기는 경고를 `console.warn` 대신 `rp2040.logger.warn`(구성 요소 이름 `SIO`)으로 보낸다. 이제 `rp2040.logger`의 로그 수준으로 이 경고를 끌 수 있다.

- 재현: core1을 띄우는 펌웨어(GP2040-CE, PicoBB, debugprobe, PicoMite)는 구현하지 않은 SIO FIFO(0x50·0x54·0x58)를 초당 수십만 번 읽고 쓴다. `LogLevel.Error`로 설정해도 경고가 출력돼 30초 실행에 출력이 약 0.9 GB 쌓였다.
- 읽기 결과(0xffffffff)와 쓰기 무시는 그대로다.
