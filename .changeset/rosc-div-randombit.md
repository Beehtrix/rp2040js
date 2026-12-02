---
'@cp949/rp2040js': minor
---

ROSC `DIV`가 출력 주파수에 반영되고 `RANDOMBIT`이 의사난수 비트를 낸다. 이전에는 `DIV`를 저장만 했고 `RANDOMBIT`은 미구현이라 `0xffffffff`를 읽었다. 그래서 MicroPython v1.20.0의 `os.urandom`이 모든 바이트가 같은 값(`2a2a2a2a2a2a2a2a`)을 냈다.

- 수정: ROSC 출력 주파수는 `roscFreq × 16 ÷ 실효 분주비`다. 실효 분주비는 표 270을 따른다. `DIV = 0xaa0 + div`에서 `div=0`은 32, 1~31은 그대로, 그 밖의 값은 31이다. 리셋값은 div=16이라 기본 6.5 MHz는 그대로다. `DIV`를 쓰면 clk_ref가 따라가고 `clocks.onChange('ref')`와 박자 생성기가 새 주파수를 받는다.
- 변경: `RP2040.roscFreq`는 "`DIV`가 리셋값(div=16)일 때의 주파수"다. `DIV`를 바꿔도 `roscFreq`는 변하지 않는다. `roscFreq`를 쓰면 현재 `DIV`를 반영한 주파수가 나온다.
- 추가: `RANDOMBIT`(`0x1c`)은 bit 0에 의사난수 비트를 낸다. 고정 시드에서 읽을 때마다 진행하고 칩 리셋이 시드로 되돌린다. 첫 읽기는 표 273의 리셋값 1이다. 쓰기는 무시한다.
- 가정: 실물 `RANDOMBIT`은 발진기 출력을 읽는다. 에뮬레이터는 xorshift32 비트열로 대신한다. `PASSWD`의 구동 세기 효과, `COUNT`, `PHASE`, `STATUS.DIV_RUNNING`은 구현하지 않는다.
