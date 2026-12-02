---
'@cp949/rp2040js': minor
---

WATCHDOG `TICK`(0x2c)을 박자 생성기가 맡는다. `rp2040.tickGenerator`가 TIMER·watchdog·SysTick에 줄 박자의 주파수와 정지 상태를 가진다.

- 추가: `rp2040.tickGenerator`와 `TickGenerator`·`TickSource` 타입. `frequency`(Hz, 정지면 0), `ticks`(정수 박자 수), `nanosUntilTick(n)`, `onChange(listener)`를 쓴다. `onChange`는 해제 함수를 돌려준다.
- 수정: `TICK` 읽기가 `CYCLES`를 돌려준다. 이전에는 `RUNNING|ENABLE`만 돌려줬고 `CYCLES`를 저장하지 않았다. 그래서 bootrom처럼 `TICK`에 `0xc`를 쓴 뒤 SET 별칭(`0x4005a02c`)으로 `0x200`을 쓰면 `CYCLES`가 지워졌다. 이제 `CYCLES=12`, `ENABLE=1`이 남는다.
- 수정: `TICK.CYCLES`가 0이 아니면 박자 주파수는 clk_ref ÷ `CYCLES`다. `CYCLES=0`이면 공칭 1 µs(1 MHz)다. clk_ref가 바뀌면 따라간다.
- 수정: `RP2040.reset()`이 `TICK`을 리셋값(`ENABLE=1`, `CYCLES=0`)으로 돌린다.
- 가정: `CYCLES=0`은 공칭 1 µs로 본다. `RUNNING`은 `ENABLE`을 따른다. `COUNT`는 모델링하지 않아 0이다. 속도가 바뀔 때 1박자 미만 경과는 버린다.
