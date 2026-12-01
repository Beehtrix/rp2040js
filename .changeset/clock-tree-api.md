---
'@cp949/rp2040js': major
---

클록 주파수를 `rp2040.clocks`에서 읽고 구독한다.

- 추가: `rp2040.clocks.frequency(name)`이 clk_ref·clk_sys·clk_peri·clk_adc 주파수(Hz)를 돌려준다. 이름 타입 `ClockName`(`'ref' | 'sys' | 'peri' | 'adc'`)을 내보낸다.
- 추가: `rp2040.clocks.onChange(name, (hz, oldHz) => { ... })`가 클록 변경을 알린다. 해제 함수를 돌려준다.
- 추가: `rp2040.clocks.update()`가 레지스터와 발진기 주파수로 클록을 다시 계산하고 바뀐 클록을 알린다.
- 깨지는 변경: `RP2040.clkSys`·`clkPeri`가 필드에서 읽기 전용 getter가 된다.
  - 하위 클래스가 이 이름을 필드로 다시 선언하면 TypeScript 오류(TS2610)가 난다. 인스턴스의 own property가 아니다. 그래서 `Object.keys(rp2040)`에 나오지 않는다.
  - strict mode 코드에서 값을 쓰면 `TypeError`가 난다. non-strict 코드(`'use strict'`가 없는 CommonJS 등)에서는 오류 없이 무시되고 클록이 바뀌지 않는다.
  - 옮기는 방법: 펌웨어처럼 CLOCKS 레지스터(`0x40008000`부터)를 쓴다. 쓴 뒤 `clocks.frequency()`가 계산값을 돌려주고 구독자가 알림을 받는다.
  - clk_sys 예: `rp2040.writeUint32(0x4000803c, (3 << 5) | 1)`은 `CLK_SYS_CTRL`의 SRC를 AUX, AUXSRC를 XOSC로 둬 clk_sys를 `xoscFreq`(12 MHz)로 만든다. 다른 주파수는 PLL_SYS(`0x40028000`)의 `FBDIV_INT`·`PRIM`을 설정한 뒤 AUXSRC를 PLL_SYS(0)로 둔다.
  - clk_peri 예: `rp2040.writeUint32(0x40008048, 1 << 11)`은 `CLK_PERI_CTRL`의 ENABLE을 켜고 AUXSRC를 clk_sys(0)로 둔다. AUXSRC(비트 7:5)는 1 PLL_SYS, 2 PLL_USB, 3 ROSC, 4 XOSC다.
  - 주의: 첫 레지스터 쓰기가 모든 클록을 레지스터 상태로 다시 계산한다. `CLK_SYS_CTRL`을 쓰지 않았으면 clk_sys가 리셋 상태대로 clk_ref(ROSC 6.5 MHz)가 된다. `CLK_ADC_CTRL`·`CLK_ADC_DIV` 쓰기도 첫 재계산이 된다. clk_peri만 바꿀 때도 clk_sys를 먼저 설정한다.
- 깨지는 변경: `RP2040.xoscFreq`·`roscFreq`가 필드에서 getter·setter로 바뀐다. 하위 클래스가 이 이름을 필드로 다시 선언하면 TypeScript 오류(TS2610)가 난다. `Object.keys(rp2040)`에는 `xoscFreq`·`roscFreq` 대신 내부 필드 `xoscHz`·`roscHz`가 나온다. 값 읽기·쓰기는 그대로 쓴다.
- 깨지는 변경: CLOCKS·PLL 레지스터 쓰기가 `RP2040.updateClocks()`를 거치지 않고 `rp2040.clocks.update()`를 부른다. `updateClocks()`를 재정의해 클록 재계산을 가로채던 하위 클래스는 `clocks.onChange()`를 쓴다.
- 깨지는 변경: `RPUART.clkPeriChanged()`가 private이 된다. UART가 clk_peri 변경을 직접 구독한다. 외부에서 호출할 필요가 없다.
- 지원 중단: `RP2040.addClockListener(listener)` 대신 `rp2040.clocks.onChange('sys', listener)`를 쓴다. `RP2040.updateClocks()` 대신 `rp2040.clocks.update()`를 쓴다. 두 메서드는 새 API에 위임한다.
- 동작 변경: 첫 클록 재계산(PLL·CLOCKS 레지스터 쓰기나 `clocks.update()` 호출) 뒤 `xoscFreq`·`roscFreq`를 바꾸면 클록을 바로 다시 계산하고 알린다. 이전에는 다음 재계산 때 반영했다.
- 동작 변경: clk_sys 리스너 안에서 읽는 `clkPeri`가 새 값이다. 모든 클록 값을 확정한 뒤 ref → sys → peri → adc 순서로 알린다.
- 동작 변경: 클록 리스너가 예외를 던져도 나머지 리스너를 부르고, 알림을 마친 뒤 첫 예외를 다시 던진다. 예외는 재계산을 일으킨 호출에서 나온다.
  - CLOCKS·PLL 레지스터 쓰기
  - `clocks.update()`, `updateClocks()`
  - 첫 재계산 뒤의 `xoscFreq`·`roscFreq` setter
  - 리스너 안의 레지스터 쓰기(재진입)
- 동작 변경: 리스너가 클록 레지스터를 써서 클록이 다시 바뀌면, 바깥 알림은 그 클록의 남은 리스너에 이전 값을 보내지 않는다. 안쪽 재계산이 새 값을 알린다.
- 동작 변경: clk_adc를 `CLK_ADC_CTRL`(ENABLE·KILL·AUXSRC)과 `CLK_ADC_DIV`(INT)로 계산한다. ADC 다중 변환(`CS.START_MANY`) 시작 간격은 48 MHz 고정 대신 clk_adc로 센 `DIV` 주기다. 예: clk_adc 12 MHz, `DIV` INT 959에서 간격은 80 µs다.
  - 간격은 max(`DIV` 주기 / clk_adc, 2 µs)다. `DIV` 주기는 1 + INT + FRAC/256이다. 2 µs는 clk_adc와 관계없는 변환 시간 `RPADC.sampleTime`이다.
  - 하드웨어 변환은 96 clk_adc 주기다. `DIV` 주기가 96 clk_adc 주기보다 짧거나 2 µs보다 짧으면 간격이 하드웨어와 다를 수 있다. 2 µs가 96주기보다 긴 경우는 clk_adc가 48 MHz보다 높을 때다. 예: clk_adc 12 MHz, `DIV` INT 59에서 에뮬레이터는 5 µs다.
