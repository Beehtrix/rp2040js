---
'@cp949/rp2040js': patch
---

SPI RX 오버런이 IRQ 라인을 세우게 하고, TX·RX DMA를 같이 쓸 때 RX FIFO가 넘치지 않게 한다(이슈 #57).

- 수정: RX FIFO가 가득 찬 상태에서 프레임이 끝나 `SSPRORINTR`이 서면 IRQ 라인을 바로 갱신한다. 이전에는 `fifosUpdated()`가 바뀐 값을 비교 기준으로 잡아 IRQ 라인을 건너뛰었다. 그래서 RORIM만 켜면 `SSPMIS.RORMIS`=1인데 SPI0 IRQ가 pending이 되지 않았다.
- 수정: 내장 시계(`SimulationClock`, `Simulator.clock`)는 같은 시각에 예약한 알람을 예약한 순서대로 울린다. 이전에는 나중에 예약한 알람이 먼저 울렸다. 그래서 `schedule(0)`으로 다시 예약한 DMA 채널이 같은 시각의 다른 채널보다 앞에 서서 끝까지 독점했다. TX·RX DMA로 9프레임 이상 보내면 RX FIFO가 넘쳤다(LBM 루프백, 기본 동기 `onTransmit`).
- 영향: 같은 나노초에 예약된 알람끼리의 순서만 바뀐다. `rp2040.clock.createAlarm()`으로 만든 사용자 알람도 같은 시각이면 예약 순서로 울린다. 코어 실행(core0·core1)은 알람이 아니라 스케줄러와 `clock.tick()`으로 진행해 바뀌지 않는다. 같은 시각에 여러 DMA 채널이 대기하면 번갈아 전송한다.
- 한계: SPI 프레임 전송 시간은 여전히 0이다. DMA `HIGH_PRIORITY`는 반영하지 않는다.
