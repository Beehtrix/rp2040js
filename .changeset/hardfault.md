---
'@cp949/rp2040js': patch
---

코어가 HardFault로 진입하는 경로를 구현한다(이슈 #6). 이전에는 정의되지 않은 명령이 경고만 남기고 넘어가고, 하드웨어에서 폴트가 나는 접근은 경고 뒤 대체 값으로 처리됐다.

- 동작 변경: 정의되지 않은 16·32비트 명령과 UDF가 HardFault(벡터 3)로 진입한다. 스택 프레임의 ReturnAddress는 폴트를 낸 명령 주소다. UDF는 더 이상 `onBreak`를 부르지 않는다. `BKPT`는 그대로 `onBreak`다. pico-sdk의 기본 HardFault 핸들러(`bkpt #0`)에 걸리면 `Simulator`가 멈춘다.
- 동작 변경: 코어 명령이 낸 버스 폴트 접근이 HardFault가 된다. 대상은 미매핑 주소 읽기·쓰기(부트 ROM 창 밖 포함), 32비트 비정렬 접근, LDRH·LDRSH·STRH의 홀수 주소 접근, XIP 미러(`0x11`~`0x13`) 쓰기다. 읽기 값(`0xffffffff`)과 쓰기 무시는 DMA·GDB 접근에서 그대로다. 구현된 주변장치의 예약·미구현 레지스터는 지금처럼 경고만 남긴다. 하드웨어에 있지만 모델이 없는 XIP 컨트롤러(`0x14000000`), XIP 캐시 SRAM(`0x15000000`), XIP_AUX(`0x50400000`) 창도 경고만 남긴다.
- 동작 변경: HardFault나 NMI를 처리하는 중 다시 fault가 나거나, HardFault 진입이나 HardFault를 선점한 NMI 진입의 벡터 읽기·스택 쓰기가 폴트를 내면 코어가 lockup으로 멈추고 `Lockup:` 오류를 남긴다. `core.lockedUp`으로 확인한다. 시계와 주변장치는 계속 진행하고 `core.reset()`이 lockup을 풀고 IPSR·스레드 모드·PRIMASK·CONTROL을 리셋 값으로 돌린다. 다른 예외 진입 중 벡터 읽기·스택 쓰기 폴트는 HardFault로 승격한다.
- 옮길 때 주의: 리셋 없이 `core.PC`만 지정해 실행하고 인터럽트를 받는 코드는 `core.SP`를 유효한 주소로 정해야 한다. 생성 직후 SP 기본값(`0xfffffffc`)은 미매핑이라 예외 프레임 쓰기가 폴트를 내 lockup이 된다. `rp2040.reset()`이나 `loadBootrom()`은 벡터 테이블에서 SP를 읽는다.
- 추가: `RP2040.busFaults`(폴트 접근 수), `CortexM0Core.lockedUp`, `CortexM0Core.raiseHardFault()`.
- 가정: 폴트를 낸 명령이 이미 바꾼 레지스터는 되돌리지 않는다. XIP `CTRL.ERR_BADWRITE`는 모델링하지 않고 미러 쓰기를 항상 폴트로 둔다. NMI 처리 중 fault와 lockup 중 NMI 동작은 데이터시트에 근거가 없어 ARMv6-M 일반 규칙을 따른다.
- 남은 항목: DMA·GDB의 16비트 비정렬 접근은 폴트로 세지 않는다. DMA 버스 에러 보고(`CHn_CTRL.READ_ERROR`·`WRITE_ERROR`)는 구현하지 않는다.
