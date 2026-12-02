---
'@cp949/rp2040js': patch
---

I2C 마스터 주소 단계가 데이터시트와 맞게 동작한다.

- 7비트 모드에서 `onConnect`에는 `IC_TAR` bit 6:0만 넘긴다.
- `IC_TAR`는 bit 11:0(`SPECIAL`, `GC_OR_START` 포함)을 저장한다.
- General Call(`SPECIAL`=1, `GC_OR_START`=0)은 주소 0x00 쓰기로 연결한다. NACK이면 `ABRT_GCALL_NOACK`를 세운다.
- General Call 중 읽기 명령은 `ABRT_GCALL_READ`로 abort한다.
