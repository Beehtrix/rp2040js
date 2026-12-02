---
'@cp949/rp2040js': patch
---

SPI flash 모델에 READ DATA(`0x03`)를 구현해 bootrom이 리셋부터 부트 2단계로 들어간다(이슈 #35, 데이터시트 §2.8.1.2, §2.8.1.3.1). 이전에는 읽기 명령이 0을 돌려줘 bootrom이 CRC32 검사에 실패하고 USB 부팅으로 넘어갔다.

- 추가: READ DATA는 주소 3바이트 뒤부터 그 주소의 flash 바이트를 차례로 돌려준다. 주소는 flash 끝에서 0번지로 감긴다. 명령과 주소를 보내는 동안의 응답은 0이다.
- bootrom B1은 표준 SPI 모드의 `0x03` 읽기로 256바이트를 SRAM5 끝 256바이트(`0x20041f00`)에 복사하고 CRC32가 맞으면 들어간다. 데이터시트는 bootrom이 `0x03` 읽기로 부트 2단계를 읽는다고 쓴다. dual·quad 읽기와 fast read(`0x0b`)는 구현하지 않는다.
- 변경 없음: SIO `GPIO_HI_IN`은 QSPI SS pad의 pull-up을 반영한다. 외부 구동이 없으면 SS를 1로 읽어 bootrom이 flash 부팅을 한다. 외부에서 low로 구동하면(BOOTSEL) flash 부팅을 건너뛴다.
- 테스트: GPIO_HI_IN의 SS pull-up 테스트를 더했다. 데모 통합 테스트 `pnpm test:bootrom-boot`가 부트 2단계 진입과 BOOTSEL 판정을 확인한다.
