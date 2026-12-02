---
'@cp949/rp2040js': patch
---

I2C `IC_SDA_HOLD`·`IC_SDA_SETUP`·`IC_SLV_DATA_NACK_ONLY`를 저장하고 `IC_TAR` bit 11:0을 저장한다(이슈 #52, 데이터시트 표 475, 표 502, 표 504, 표 508).

- 수정: `IC_SDA_HOLD`는 리셋값 0x00000001을 갖고 bit 23:0을 저장한다. 이전에는 값을 저장하지 않아 읽기가 늘 1이었다. 쓴 값의 bit 0이 0이면 "Unimplemented write to IC_SDA_HOLD" 경고가 났다(pico-sdk `i2c_set_baudrate()`, 125 MHz·400 kHz에서 38). bit 0이 1이면 경고 없이 무시됐다.
- 수정: `IC_SDA_SETUP`(리셋값 0x64, bit 7:0)과 `IC_SLV_DATA_NACK_ONLY`(리셋값 0, bit 0)를 구현한다. 이전에는 미구현 레지스터 경고를 냈다.
- 수정: 세 레지스터는 `IC_ENABLE[0]`=1일 때 쓰기를 무시한다. #50의 설정 레지스터 보호와 같은 경로다.
- 수정: `IC_TAR`는 bit 11:0(SPECIAL, GC_OR_START 포함)을 저장한다. 연결 주소와 General Call 판정은 bit 9:0만 쓴다.
- 변경: 공개 필드 `RPI2C.targetAddress`는 `IC_TAR` bit 11:0 값을 담는다. 주소만 필요하면 `& 0x3ff`를 쓴다.
- 한계: SDA hold·setup 타이밍, slave NACK, General Call·START BYTE 명령은 모델링하지 않는다. `IC_SDA_SETUP`의 최솟값 2는 하드웨어 보정 문구가 없어 쓴 값을 그대로 저장한다.
- 가정: `IC_SLV_DATA_NACK_ONLY`는 slave 비활성 조건(`IC_STATUS[6]`=0)도 요구한다(표 504). slave 활동을 모델링하지 않아 `IC_ENABLE[0]`만 검사한다.
- 영향: pico-sdk `i2c_set_baudrate()`는 `enable = 0` 뒤에 `IC_SDA_HOLD`의 TX_HOLD만 XOR 별칭으로 바꾼다. 이제 이 값이 저장되고 RX_HOLD는 남는다.
