---
'@cp949/rp2040js': patch
---

I2C `IC_CON` 쓰기를 `IC_ENABLE`=0일 때로 제한하고 raw ACTIVITY를 버스 활동으로 세운다(이슈 #47, 데이터시트 표 474, 표 484, 표 494).

- 수정: `IC_ENABLE`=1일 때 `IC_CON` 쓰기를 무시한다. 꺼져 있을 때는 bit 9:0만 저장한다. bit 10은 RO, bit 31:11은 Reserved다.
- 수정: 마스터가 START 조건을 내면 `IC_RAW_INTR_STAT.ACTIVITY`가 선다. 전송이 끝나 유휴가 되어도 지울 때까지 남는다.
- 수정: `IC_CLR_ACTIVITY` 읽기는 버스가 유휴일 때만 ACTIVITY를 지운다. 읽기 값은 읽기 전 ACTIVITY 상태다.
- 가정: `IC_CLR_INTR` 읽기도 ACTIVITY는 버스가 유휴일 때만 지운다. 데이터시트는 이 경우를 따로 쓰지 않는다.
- 유지: `IC_ENABLE`=0은 ACTIVITY를 바로 지운다.
- 영향: pico-sdk는 `IC_ENABLE`=0일 때만 `IC_CON`을 쓴다. ACTIVITY는 `IC_INTR_MASK` 리셋값(0x8ff)에서 마스크되어 있다. 그래서 SDK 기본 경로의 IRQ 동작은 이전과 같다.
