---
'@cp949/rp2040js': major
---

ADC 변환 시간을 96 clk_adc 주기로 계산한다(데이터시트 §4.9.2.1, 이슈 #5).

- 깨지는 변경: `RPADC.sampleTime`이 필드(`readonly sampleTime = 2`)에서 읽기 전용 getter가 된다. 96 / clk_adc(µs)를 돌려준다. 기본 clk_adc 48 MHz에서는 이전과 같은 2 µs다.
  - 하위 클래스가 이 이름을 필드로 다시 선언하면 TypeScript 오류(TS2610)가 난다. 인스턴스의 own property가 아니다. 그래서 `Object.keys(rp2040.adc)`에 나오지 않는다.
  - strict mode 코드에서 값을 쓰면 `TypeError`가 난다.
  - 선언 타입이 리터럴 `2`에서 `number`가 된다.
  - 옮기는 방법: 변환 시간을 바꾸려면 `CLK_ADC_CTRL`·`CLK_ADC_DIV`로 clk_adc를 바꾼다. 단일 변환(`CS.START_ONE`)과 `onADCRead` 기본 구현이 이 값을 쓴다.
- 동작 변경: 다중 변환(`CS.START_MANY`) 시작 간격은 ceil(96 / `DIV` 주기) × `DIV` 주기 clk_adc 주기다. `DIV` 주기는 1 + INT + FRAC/256이다. 변환 중에 온 트리거는 무시된다(§4.9.2.2). 이전에는 max(`DIV` 주기 / clk_adc, 2 µs)였다.
  - 예: clk_adc 12 MHz·`DIV` INT 59에서 5 µs → 10 µs, 48 MHz·INT 59에서 2 µs → 2.5 µs, 12 MHz·`DIV` 0에서 2 µs → 8 µs. 48 MHz·INT 47은 2 µs 그대로다.
  - 변환이 끝나는 96주기째에 온 트리거는 받는다고 가정한다. 데이터시트에 이 경계 규칙이 없다.
  - FRAC은 평균 `DIV` 주기로 계산한다. `DIV` 주기가 96 미만이고 FRAC이 0이 아니면 간격이 하드웨어보다 최대 약 2배 길 수 있다. 예: INT 94·FRAC 255는 이전 96주기, 이제 약 192주기다.
