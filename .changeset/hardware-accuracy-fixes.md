---
'@cp949/rp2040js': patch
---

RP2040 데이터시트와 다르게 동작하던 레지스터와 메모리 동작을 고친다.

- clocks: `CLK_REF_DIV`·`CLK_ADC_DIV`를 읽으면 INT 필드(비트 9:8)를 돌려준다. `CLK_RTC_DIV`는 INT(31:8)와 FRAC(7:0)를 모두 돌려준다. 이전에는 세 레지스터 모두 비트 5:4만 돌려주어 쓴 분주값을 읽을 수 없었다.
- ADC: 라운드로빈 변환이 `CS.RROBIN`에 지정한 채널을 변환한다. 이전에는 채널 1~3이 채널 0으로 바뀌었다.
- ADC: 결과 FIFO가 4칸에서 8칸으로 늘어난다.
- ADC: `CS.ERR_STICKY`에 1을 쓰면 `CS.ERR_STICKY`가 지워진다. 이전에는 `FCS.UNDER`가 지워졌다.
- USB: 호스트 모드에서 `SIE_STATUS.SPEED`에 쓰면 `INTR.HOST_CONN_DIS`가 지워진다. `SPEED` 값은 유지한다.
- PIO: `CTRL.SM_ENABLE`이 꺼진 상태 머신은 명령 메모리를 실행하지 않는다. `SMx_INSTR` 쓰기로 즉시 실행하는 명령은 그대로 실행한다.
- timer: `PAUSE`가 1이면 카운터와 알람이 멈추고, 0이 되면 남은 카운트부터 이어 간다.
- timer: `TIMELW`에 쓴 뒤 `TIMEHW`에 쓰면 64비트 카운터가 그 값으로 바뀌고, 무장된 알람은 새 카운터를 기준으로 다시 걸린다.
- 메모리: `0x21000000`–`0x2103FFFF`의 스트라이프 없는 SRAM 미러가 SRAM 뱅크 0~3에 매핑된다. 이전에는 읽으면 `0xFFFFFFFF`를 돌려주었다.
- 메모리: 부트 ROM 영역에 쓰면 무시한다. 이전에는 ROM 내용이 바뀌었다. GDB 메모리 쓰기도 같다. ROM 내용은 `loadBootrom()`으로만 바꾼다.
- DMA: pacing timer(`TIMER0`~`TIMER3`)가 TREQ를 `(X/Y) * clk_sys` 속도로 낸다. 간격은 clk_sys 1주기 이상이다. 이전에는 간격이 `(X/Y) / clk_sys`로 계산되어 X=1, Y=1000에서 8 µs 대신 8e-6 µs였다.
- DMA: `TIMER3`의 X를 비트 31:16에서 읽는다. 이전에는 비트 31:4를 X로 읽었다.
- `Simulator`: 명령 실행 시간을 125 MHz 고정값 대신 clk_sys 기준으로 계산한다. 실행 중 클록이 바뀌면 다음 명령부터 새 주기를 적용한다.
