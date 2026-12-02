---
'@cp949/rp2040js': major
---

주변장치의 인터럽트 레지스터(raw·enable·force·status)와 IRQ 라인 갱신을 `InterruptRegisters`로 모았다. 대상은 ADC, DMA, I2C, PIO, PWM, RTC, SPI, Timer, UART, USB다.

- 추가: `BasePeripheral.interrupts`(선택 필드)가 `InterruptRegisters`를 가리킨다. 위 주변장치는 `interrupts.raw`로 raw 값을, `interrupts.status(group)`으로 status 값을 읽는다. `interrupts.refresh()`가 IRQ 라인을 현재 값으로 다시 보낸다. `InterruptRegisters`는 패키지 진입점에서 내보내지 않는다.
- 깨지는 변경: 아래 공개 멤버를 없앴다. 대신 `peripheral.interrupts`를 쓴다. enable·force 값은 레지스터를 읽는다.
  - `RPADC`: `intEnable`, `intForce`, `intRaw`, `intStatus`, `checkInterrupts()`
  - `RPDMA`: `intRaw`, `intStatus0`, `intStatus1`, `checkInterrupts()`
  - `RPI2C`: `intRaw`, `intEnable`, `intStatus`
  - `RPPIO`: `irq0IntEnable`, `irq0IntForce`, `irq1IntEnable`, `irq1IntForce`, `intRaw`, `irq0IntStatus`, `irq1IntStatus`, `checkInterrupts()`
  - `RPPWM`·`RPSPI`: `intStatus`, `checkInterrupts()`
  - `RPUART`: `checkInterrupts()`
  - `RPTimer`·`RPUSBController`: `intStatus`
- 동작 변경: 상태가 바뀔 때마다 그 주변장치의 IRQ 라인을 모두 다시 보낸다. 레벨이 같아도 보낸다. USB의 `SIE_STATUS` 쓰기, I2C의 `IC_ENABLE`로 끄는 쓰기와 `reset()`은 호출이 한 번 늘어난다. 라인의 최종 레벨은 같다.
- 동작 변경: `writeUint32`를 버스를 거치지 않고 직접 불러도 INTE·INTF·INTR 지우기를 처리한다.
