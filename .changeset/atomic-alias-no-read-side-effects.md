---
'@cp949/rp2040js': patch
---

ADC `FIFO`와 PIO `RXF0`~`RXF3`에 SET·CLR·XOR 별칭으로 써도 FIFO에서 값을 꺼내지 않는다. 이전에는 별칭 쓰기가 레지스터를 먼저 읽어서 결과가 사라졌다.

- 근거: 데이터시트 §2.1.2. 이 둘은 칩이 별칭을 직접 처리하므로 읽기가 없다. I2C·UART·SPI·SSI는 bus interposer가 읽기-수정-쓰기로 바꾸므로 이전 동작을 그대로 둔다.
- 주변장치를 직접 구현하는 경우 `BasePeripheral`에 보호된 메서드 `peekUint32`가 추가됐다. 기본 동작은 이전과 같다.
