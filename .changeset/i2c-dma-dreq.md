---
'@cp949/rp2040js': patch
---

I2C `IC_DMA_CR`(0x88), `IC_DMA_TDLR`(0x8c), `IC_DMA_RDLR`(0x90)을 구현하고 DMA 요청(DREQ)을 낸다(데이터시트 §4.3.17).

- 수정 전: 세 레지스터는 읽으면 `0xffffffff`였고 쓰기는 무시됐다. I2C DREQ를 내지 않아 DREQ_I2Cn_TX·RX로 페이싱하는 DMA 채널이 진행하지 않았다.
- 수정 후: `IC_DMA_CR`의 `TDMAE`(비트 1)·`RDMAE`(비트 0)와 `IC_DMA_TDLR`·`IC_DMA_RDLR`(각 4비트)을 저장하고 읽는다. 리셋값은 0이다.
- TX DREQ는 `TDMAE`가 1이고 TX FIFO 수준이 `DMATDL` 이하일 때 선다. RX DREQ는 `RDMAE`가 1이고 RX FIFO 수준이 `DMARDL`+1 이상일 때 선다.
- 타입 변경: `RPI2C` 생성자가 네 번째 인자 `{ tx, rx }`(DREQ 채널 번호)를 받는다. `RP2040`이 만드는 `i2c[0]`·`i2c[1]`에는 영향이 없다.
