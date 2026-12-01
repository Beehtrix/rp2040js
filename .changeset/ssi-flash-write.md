---
'@cp949/rp2040js': patch
---

SSI를 통한 flash 쓰기·지우기를 처리한다(이슈 #21). 펌웨어의 파일 쓰기가 저장되지 않던 문제를 고친다.

- 추가: SSI가 외장 SPI flash 모델에 프레임을 전달한다. 지원 명령은 WREN 0x06, WRDI 0x04, RDSR 0x05·0x35, WRSR 0x01, page program 0x02, erase 0x20·0x52·0xD8·0x60·0xC7이다. flash 배열은 XIP 읽기와 같다.
  - 쓰기·지우기는 즉시 끝나므로 RDSR의 WIP는 항상 0이다. 시뮬레이션 목적의 가정이다.
  - page program은 기존 값과 비트 AND로 쓰고 256바이트 페이지 안에서 감긴다. 명령은 CS가 올라갈 때 확정한다.
  - RDSR2의 QE는 켜진 채로 시작한다. 부트 2단계가 QE가 꺼져 있을 때만 상태 레지스터를 쓰기 때문이다. 가정이다.
- 추가: IO_QSPI(`0x40018000`)를 구현한다. 핀별 CTRL(FUNCSEL·OUTOVER·OEOVER·INOVER·IRQOVER)을 저장하고 SS의 STATUS를 계산한다. 인터럽트 레지스터(INTR~DORMANT_WAKE_INTS)는 읽으면 0이고 쓰기는 버린다.
- 추가: SS pad 레벨은 FUNCSEL이 0(`xip_ss_n`)이면 SSI가 정하고, 그 밖이면 pull-up(리셋 `0x5a`)으로 high다. OUTOVER·OEOVER를 적용한다. SIO 기능(FUNCSEL 5)은 모델링하지 않는다.
  - SSI가 정하는 CS는 `SER` 비트 0, `SSIENR`, 첫 프레임 쓰기로 내려가고 SR 읽기로 올라간다. 하드웨어는 송신 FIFO가 빌 때 CS를 올리므로 펌웨어가 SR로 유휴를 확인하면 올라간 것으로 본다. 가정이다.
- 동작 변경: SSI DR0가 수신 FIFO(16단)를 거친다. SR의 RFNE와 RFF, RXFLR이 FIFO를 따른다. 이전에는 SR이 항상 RFNE였고 DR0 쓰기는 `0x05`만 반응했다.
  - RXFLR·TXFLR 쓰기는 무시한다(읽기 전용). TXFLR은 전송이 즉시 끝나므로 항상 0이다.
  - `SSIENR`을 끄면 수신 FIFO가 비고, 꺼진 동안 쓴 프레임은 버려진다.
- 동작 변경: bootrom 없이 `0x10000000`부터 시작하는 펌웨어는 flash가 SSI 명령을 받으려면 IO_QSPI `GPIO_QSPI_SS_CTRL`(`0x4001800c`)에 FUNCSEL 0, SSI `SER`(`0x18000010`)에 1을 써야 한다. 리셋 상태의 SS는 구동되지 않아 high다. bootrom은 부트 2단계 전에 이 설정을 한다. 쓰지 않으면 부트 2단계의 상태 레지스터 확인이 `0xff`를 읽고 멈춘다.
  - `rp2040.core.PC = 0x10000000` 대신 `rp2040.bootFromFlash()`를 호출한다.
- 추가: `RP2040.bootFromFlash()`. 위 두 레지스터를 쓰고 PC를 `0x10000000`에 둔다.
