---
'@cp949/rp2040js': major
---

SysTick을 ARMv6-M B3.3 규칙에 맞춘다. 이전에는 카운터가 0이 되는 즉시 RVR을 다시 싣고 만료를 냈다. 그래서 주기가 RVR tick이었고, CVR이 0인 채 켜면 바로 만료했다.

- 수정: 만료는 CVR이 1에서 0이 되는 전이에서만 낸다. 주기는 RVR + 1 tick이다. 0에서 RVR을 싣는 tick은 만료가 아니다.
- 수정: `SYST_CVR` 쓰기가 CVR과 COUNTFLAG를 지운다. 이전에는 CVR만 지웠다.
- 수정: `SYST_RVR`는 24비트로 잘라 저장한다. 읽기도 24비트 값을 돌려준다. 새 값은 진행 중인 주기가 아니라 다음 재장전부터 적용한다.
- 수정: RVR이 0이면 재장전 뒤 만료가 없다.
- 영향: CVR이 0인 채 켜면 첫 만료가 RVR + 1 tick 뒤다.
- 깨지는 변경: `RPPPB`(`RP2040.ppb`)의 공개 멤버 `systickCountFlag`, `systickClkSource`, `systickIntEnable`, `systickReload`, `systickTimer`, `systickAlarm`을 없앴다. 대신 PPB 레지스터를 읽는다. 예: `rp2040.ppb.readUint32(0x18)`은 core0의 `SYST_CVR`, `rp2040.ppbFor(rp2040.cores[1]).readUint32(0x10)`은 core1의 `SYST_CSR`다. `SYST_CSR` 읽기는 COUNTFLAG를 지운다.
- 가정: 만료 시각은 카운터가 0이 되는 순간이다. 데이터시트와 ARM 원문은 대조하지 않았다.
