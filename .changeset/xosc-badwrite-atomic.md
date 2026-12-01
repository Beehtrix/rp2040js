---
'@cp949/rp2040js': patch
---

XOSC `STATUS.BADWRITE`의 원자적 쓰기(XOR·SET·CLR 별칭)가 쓰지 않은 상태로 `BADWRITE`를 지우던 문제를 고친다(이슈 #11).

- 수정: `STATUS`는 쓴 값의 bit 24가 1일 때만 `BADWRITE`를 지운다. 이전에는 `BADWRITE`가 켜져 있으면 원자적 쓰기가 bit 24를 쓰지 않아도 지웠고, XOR로 bit 24에 1을 쓰면 오히려 남았다.
- 변경: CLR 별칭으로 bit 24에 1을 쓰면 이제 `BADWRITE`를 지운다. 이전에는 남았다. 이 동작은 데이터시트에 근거가 없는 가정이다.
- 일반 쓰기의 동작은 그대로다.
- 가정: 원자적 별칭이 WC 비트를 어떻게 다루는지는 데이터시트에 없다. UART·Timer·USB·PIO·ADC·SPI·PWM과 같은 방식(쓴 값의 1인 비트를 지움)을 따른다. CLR 별칭으로 bit 24를 쓸 때의 동작은 근거가 없어 테스트로 고정하지 않는다.
