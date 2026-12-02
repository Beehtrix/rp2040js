---
'@cp949/rp2040js': patch
---

I2C 마스터 주소 단계의 7-bit 마스크와 General Call을 데이터시트에 맞춘다(이슈 #55, 데이터시트 표 475, 표 484, 표 503, §4.3.6.4). PR #56 참고.

- 수정: 7-bit 모드에서는 `IC_TAR` bit 6:0만 `onConnect`에 넘긴다. 이전에는 bit 7:0을 넘겨 0x80 이상의 주소가 나갔다.
- 수정: General Call(`IC_TAR.SPECIAL`=1, `GC_OR_START`=0)은 bit 9:0을 무시하고 주소 0x00, 쓰기 모드로 연결한다. 아무도 ACK하지 않으면 `ABRT_GCALL_NOACK`를 세운다. SPECIAL을 지울 때까지 General Call 모드에 남는다.
- 수정: General Call을 보낸 뒤 읽기 명령은 읽지 않고 `ABRT_GCALL_READ`로 abort한 뒤 STOP을 낸다. 첫 명령이 읽기여도 General Call 주소(쓰기)를 먼저 보낸다.
- 해석: `ABRT_GCALL_READ`는 실행하지 않은 읽기 명령과 그 뒤 명령을 TX FIFO에서 비우고 `TX_FLUSH_CNT`에 센다. 주소 NACK가 첫 명령을 세는 것과 같은 기준이다.
- 해석: 첫 명령이 읽기이고 General Call에 아무도 ACK하지 않으면 주소 단계에서 끝나므로 `ABRT_GCALL_NOACK`만 세운다.
- 가정: 읽기 명령에 RESTART가 붙어도 General Call 주소를 다시 보내지 않고 abort한다. 표 503 문장만으로는 반복 START 전후를 정할 수 없다.
- 가정: SPECIAL=0이면 bit 9:0이 0이어도 일반 7-bit 주소로 보고 NACK에 `ABRT_7B_ADDR_NOACK`를 세운다. 표 475 SPECIAL=0 "use IC_TAR normally"와 표 503 bit 0 "the address sent was not acknowledged"를 따른다. 버스에 나가는 바이트는 General Call 주소와 같은 0x00 쓰기이고 실물은 확인하지 않았다. 이전에는 주소 0을 General Call로 보고 `ABRT_GCALL_NOACK`를 세웠다.
- 가정: START BYTE(SPECIAL=1, GC_OR_START=1)는 START BYTE와 반복 START를 모델링하지 않고 IC_TAR 주소 연결로 근사한다. §4.3.6.4는 START BYTE 뒤 RESTART를 내고, 표 484 RESTART_DET Note는 START BYTE 전송에서 RESTART가 주소 필드보다 먼저 온다고 쓴다. `ABRT_SBYTE_ACKDET`·`ABRT_SBYTE_NORSTRT`는 세우지 않는다.
- 영향: pico-sdk는 7비트 주소만 쓰고 SPECIAL을 켜지 않는다. 그래서 SDK 경로는 이전과 같다.
