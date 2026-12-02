---
'@cp949/rp2040js': patch
---

XIP_CTRL(`0x14000000`)의 `CTRL`·`FLUSH`·`STAT`·`CTR_HIT`·`CTR_ACC`를 구현한다(이슈 #36, 데이터시트 §2.6.3.6 표 155~160, §2.1.2). 이전에는 모델이 없는 창이라 `0x14003000` 같은 원자적 별칭 쓰기가 "Write to undefined address" 경고만 남기고 무시됐다.

- 추가: `CTRL`은 `POWER_DOWN`·`ERR_BADWRITE`·`EN`을 저장한다. 리셋값은 0x3이다. `POWER_DOWN`에 1을 쓰면 `EN`이 0이 된다. SET·CLR·XOR 별칭 쓰기는 다른 주변장치와 같이 쓴 비트만 바꾼다.
- 추가: `FLUSH` 쓰기는 바로 끝나고 `FLUSH`는 0을 읽는다. `STAT`은 flush 완료와 빈 스트리밍 FIFO(0x3)를 읽는다. `CTR_HIT`은 캐시가 없어 0을 읽는다. `CTR_ACC`는 XIP 접근을 세지 않아 0을 읽는다. 하드웨어는 XIP 접근마다 올린다(표 160).
- 변경: XIP 미러(`0x11000000`~`0x13ffffff`) 쓰기는 `CTRL.ERR_BADWRITE`가 1(리셋값)일 때만 버스 폴트다. 0이면 경고와 폴트 없이 무시한다(표 156).
- 변경 없음: 별칭 주소 읽기 값은 `0xffffffff`다. 경고는 버스 경고 대신 주변장치 경고(`Unimplemented peripheral read`)로 남는다. `EN`·`POWER_DOWN`은 저장만 하고 flash 읽기에 영향이 없다.
- 지원하지 않는 것: 캐시, 스트리밍 FIFO, 캐시 SRAM 창(`0x15000000`), XIP_AUX. `STREAM_ADDR`·`STREAM_CTR`·`STREAM_FIFO` 읽기는 경고와 `0xffffffff`다.
- 단순화: 리셋 직후 `STAT.FLUSH_READY`는 1이다. 표 158 리셋 열은 0이고, 같은 표와 §2.6.3.2는 XIP 블록 리셋 때 flush(약 1024 사이클)가 일어난다고 쓴다. 이 모델은 flush를 바로 끝내므로 "진행 중이 아니면 1" 정의를 따른다.
