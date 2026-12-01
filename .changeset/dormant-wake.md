---
'@cp949/rp2040js': patch
---

dormant 깨우기 경로를 추가한다(이슈 #15). 이전에는 펌웨어가 XOSC·ROSC를 dormant로 만들면 `STATUS.STABLE`이 켜지지 않아 SDK의 `xosc_dormant()`, `rosc_set_dormant()` 폴링이 끝나지 않았다.

- 추가: clk_sys의 근원 발진기(clk_ref 경유, PLL은 XOSC 근원)가 `DORMANT`에 coma 값(0x636f6d61)을 쓰면 칩이 dormant에 들어간다. core는 명령을 실행하지 않고 `SimulationClock`도 진행하지 않는다. 알람과 타이머가 멈춘다. `RP2040.step()`은 아무것도 실행하지 않는다.
- 추가: `Simulator.execute()`는 dormant 동안 빈 반복 없이 `setTimeout(0)`으로 양보하며 기다린다. 실행 중에 dormant가 되면 그 명령까지 실행하고 멈춘다.
- 추가: IO_BANK0 dormant_wake INTS가 0이 아니게 되면 칩이 깨어난다. dormant인 발진기를 모두 깨우고, 켜져 있으면 `STABLE`이 켜지며 `DORMANT`는 WAKE로 읽힌다. 진입할 때 INTS가 이미 켜져 있으면 바로 깨어난다.
- 변경 없음: 근원이 아닌 발진기만 dormant이면 실행은 계속된다. 깨우기 신호는 GPIO뿐이다. RTC 깨우기는 아직 없다(이슈 #16).
- 가정: 깨어날 때 startup 지연 없이 즉시 `STABLE`이 된다. dormant 중에는 시계가 멈춰 있어 지연을 관찰할 수 없다. 깨어난 뒤 `DORMANT`는 WAKE로 읽힌다. 데이터시트에 근거가 없다.
- 가정: 깨우기 요청은 `INTS`가 하나라도 켜진 상태다. proc0 INTE는 깨우기에 영향이 없다. 입력 변화 시점(`GPIOPin.setInputValue`)과 진입 시점에 확인한다.
- 추가: 정지 중 디버거가 쓴 `DORMANT` wake, dormant_wake `INTE`·`INTF`, `CLK_REF_CTRL`·`CLK_SYS_CTRL`의 근원 변경도 정지 상태를 다시 판단한다.
- 가정: 데이터시트 §2.11.3은 "DORMANT does not halt PLLs"라고 쓴다. 에뮬레이터는 clk_sys 근원이 PLL이면 XOSC로 보고 XOSC가 dormant일 때 칩을 멈춘다. SDK는 PLL을 끈 뒤 dormant에 들어가므로 준수 펌웨어에는 영향이 없다.
- 가정: 깨어날 때 dormant인 발진기를 모두 깨운다. 데이터시트 §2.11.3은 발진기 하나를 다시 시작한다고 쓴다.
- 한계: 정지 중에는 DMA와 PIO도 진행하지 않는다.
