---
'@cp949/rp2040js': patch
---

I2C 설정 레지스터를 `IC_ENABLE[0]`=0일 때만 쓰게 하고 최솟값·SPEED를 보정하며 `IC_FS_SPKLEN` 홀수 쓰기를 고친다(이슈 #50, 데이터시트 표 474·475·476·478~481·511·513, §4.3.6.3).

- 수정: `IC_TAR`·`IC_SAR`·`IC_SS_SCL_HCNT`·`IC_SS_SCL_LCNT`·`IC_FS_SCL_HCNT`·`IC_FS_SCL_LCNT`·`IC_FS_SPKLEN`은 `IC_ENABLE[0]`=1일 때 쓰기를 무시한다.
- 수정: 최솟값보다 작은 값을 쓰면 최솟값으로 저장한다. SS·FS HCNT는 6, SS·FS LCNT는 8, `IC_FS_SPKLEN`은 1이다.
- 수정: `IC_FS_SPKLEN`은 bit 7:0을 저장하고 홀수 값도 받는다. 이전에는 쓴 값의 bit 0을 `IC_ENABLE`처럼 검사해 홀수 값을 무시했다. pico-sdk `i2c_set_baudrate()`가 쓰는 값(125 MHz·400 kHz에서 11)도 무시됐다.
- 수정: `IC_CON.SPEED`에 0·3을 쓰면 2(Fast)로 저장한다. 이전에는 0을 3(High speed)으로 바꾸고 3은 그대로 뒀다.
- 근거: `IC_TAR`는 표 475 설명 "This register can be written to only when IC_ENABLE[0] is set to 0"과 §4.3.6.3 Note "The DW_apb_i2c must be completely disabled before the target slave address register ( IC_TAR ) can be reprogrammed."를 따른다.
- 가정: 켜진 동안 `IC_TAR` 쓰기를 무시하는 것은 가정이다. 다른 레지스터와 달리 표 475에는 "Writes at other times have no effect" 문구가 없다. 표 475 Note의 TX FIFO 사용 중 TAR 갱신은 반영하지 않는다.
- 영향: pico-sdk는 `enable = 0`을 쓴 뒤에만 이 레지스터와 `IC_CON`을 쓴다. 그래서 SDK 경로는 쓰기 보호의 영향을 받지 않는다.
