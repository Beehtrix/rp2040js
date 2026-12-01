---
'@cp949/rp2040js': patch
---

ADC의 후속 결함을 고친다(이슈 #9). 근거는 데이터시트 §4.9.6 표 589(`CS`)·표 591(`FCS`)이다.

- 동작 변경: `CS.START_ONE`(데이터시트 이름 `START_ONCE`)은 읽으면 0이다(self-clearing). 이전에는 쓴 값이 남아, 원자적 set·clear·xor 쓰기가 그 1을 다시 써서 단일 변환을 시작할 수 있었다.
- 동작 변경: 원자적 쓰기는 `CS.ERR_STICKY`와 `FCS.OVER`·`UNDER`를, 쓴 값의 해당 비트가 1일 때만 지운다. set·clear·xor 별칭 모두 UART·Timer·USB·PIO와 같은 방식이며, 별칭별 하드웨어 동작은 데이터시트에 없다. 이전에는 다른 비트를 set·clear·xor해도 켜져 있던 오류 플래그가 지워질 수 있었다.
- 수정: `onADCRead` 재정의 안에서 `completeADCRead()`를 바로 부르고 96 / `DIV` 주기가 정수가 아니면, 다중 변환 시작 간격이 96 clk_adc 주기 짧았다. 이제 기본 `onADCRead`와 간격이 같다. 예: 48 MHz·`DIV` INT 959에서 18 µs → 20 µs.
- 수정: `onADCRead`가 예외를 던지면 ADC가 변환 중 상태로 남아 다음 변환을 시작하지 않았다. 이제 변환 중 상태를 해제하고 예외를 다시 던진다.
