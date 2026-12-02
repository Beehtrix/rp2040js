---
'@cp949/rp2040js': patch
---

VREG_AND_CHIP_RESET(`0x40064000`)을 구현한다(이슈 #32, 데이터시트 §2.10.6 표 189~192, §2.12.6·§2.12.7). 이전에는 미구현 주변장치라 읽기가 `0xffffffff`를 돌려줬다. 그래서 부트 ROM이 `CHIP_RESET.PSM_RESTART_FLAG`를 1로 읽고 safe mode의 WFI 루프(PC `0x30`)에 머물렀다.

- 추가: `VREG`는 VSEL·HIZ·EN을, `BOD`는 VSEL·EN을 저장한다. 생성 직후 `VREG`는 0x10b1(1.10V, EN=1, ROK=1), `BOD`는 0x91(0.860V, EN=1)을 읽는다. 예약 비트와 ROK는 쓰기로 바뀌지 않는다.
- 추가: `CHIP_RESET`은 생성 직후 `HAD_POR`(0x100)을 읽는다. `HAD_*`는 읽기 전용이다. `PSM_RESTART_FLAG`는 쓴 값의 1인 비트로 지운다.
- 추가: `rp2040.vregAndChipReset.chipReset(source)`가 리셋 원인(`'power-on'`, `'run'`, `'debug-port'`)에 맞는 `HAD_*` 필드 하나를 세우고 VREG·BOD를 리셋값으로 되돌린다. `debug-port`는 `PSM_RESTART_FLAG`도 세운다. 코어와 다른 주변장치는 리셋하지 않는다. 리셋 원인 타입 `ChipResetSource`를 내보낸다.
- 전압과 전류는 모델링하지 않는다. 레귤레이터 출력, brown-out 감지, VSEL을 올릴 때 ROK가 잠시 내려가는 동작은 없다.
- 가정: `VREG.ROK`는 normal 모드(EN=1, HIZ=0)에서 1이다. §2.10.4는 high impedance 모드에서 ROK가 내려간다고 쓴다. shutdown 모드(EN=0)는 출력이 0V이므로 ROK를 0으로 둔다.
- 가정: 표 190·192의 리셋 열은 ROK와 `HAD_POR`을 0으로 쓴다. 코어가 실행되는 시점에는 레귤레이터가 출력 중이고 칩이 전원 인가로 시작했으므로 둘 다 1로 읽는다(§2.10.4, §2.12.7).
- 가정: 원자적 별칭이 WC 비트에 주는 효과는 데이터시트에 없다. 다른 주변장치와 같이 쓴 값의 1인 비트를 지운다.
- `power-on`·`run` 리셋은 `PSM_RESTART_FLAG`를 지운다. §2.12.1은 전원 인가·brown-out·RUN 핀 리셋이 칩 전체를 기본 상태(표 192 리셋값 0)로 되돌린다고 쓴다.
- 제한: 부트 ROM은 이제 flash 부팅을 시도하지만 부트 2단계를 읽지 못하고 USB 부팅으로 넘어간다. flash 모델이 읽기 명령(`0x03`)을 지원하지 않는다.
