---
'@cp949/rp2040js': major
---

GPIO 핀의 출력 소스 선택, pad 레벨 해석, 갱신 알림을 `GPIOPin` 한 곳으로 모았다. 핀 출력이 바뀐 경로와 순서는 그대로다.

- 깨지는 변경: `GPIOPin`의 `ctrl`, `padValue`, `irqStatus`, `irqEnableMask`, `irqForceMask`가 읽기 전용이다. 이전에는 쓸 수 있었다. 쓰기는 `writeCtrl`, `writePad`, `writeIrqEnable`, `writeIrqForce`를 쓴다. 필드를 직접 쓰면 입력 반영, 인터럽트 계산, PWM B 입력 갱신이 빠졌다.
- 변경: `GPIOPin.settlePad()`가 비공개다. `reset()`이 부른다.
- 추가: `GPIOPin.irqMasked(enable, force)`와 `irqMaskedStatus`가 INTS 니블을 `(INTR & INTE) | INTF`로 계산한다. core1과 dormant_wake의 INTS도 같은 식이다.
- 추가: `RP2040.gpioOutputSources`는 FUNCSEL별 출력 소스 등록부다. 타입은 패키지 진입점으로 내보내지 않는다.
- 수정: 블록 리셋 뒤에는 어느 블록이든 모든 GPIO 핀을 한 번 다시 평가한다. 이전에는 PIO0·PIO1·PWM을 IO_BANK0 없이 리셋할 때만 했다. 값이 바뀐 핀의 리스너만 불리므로 그 밖의 동작은 같다.
