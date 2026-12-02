---
'@cp949/rp2040js': patch
---

`USBCDC`가 CDC 인터페이스를 여러 개 노출하는 장치에서 첫 CDC로 데이터를 주고받는다. 이전에는 설정 디스크립터의 마지막 CDC 데이터 인터페이스를 골랐다.

- 재현: R2P2 PicoRuby(FemtoRuby 4.0.5)는 CDC를 3개 노출하고 셸을 첫 CDC에 낸다. 이전에는 셸 출력이 보이지 않았고 입력에도 응답하지 않았다.
- `SET_CONTROL_LINE_STATE`(DTR·RTS)를 고른 CDC의 통신 인터페이스 번호로 보낸다. bmRequestType도 USB CDC PSTN 1.2 §6.3.12대로 0x21(클래스, 인터페이스 수신자)로 바꿨다. 이전에는 0x20(장치 수신자), wIndex 0이었다.
