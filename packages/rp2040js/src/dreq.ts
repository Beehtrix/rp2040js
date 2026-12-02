import { DREQChannel } from './peripherals/dma.js';

/**
 * 주변장치가 DMA에 내는 요청(DREQ) 신호의 레벨 저장소다. `RP2040`이 소유한다.
 * - 주변장치는 자기 조건을 계산해 `set()`으로 레벨만 알린다. 한 사이클짜리 요청은 `pulse()`로 낸다. 조건 계산은 주변장치마다 달라 여기서 하지 않는다.
 * - 레벨이 낮음에서 높음으로 바뀔 때만 깨우기 콜백을 부른다. 이미 높은 레벨을 다시 올려도 부르지 않는다.
 * - DMA 블록을 리셋해도 이 저장소는 건드리지 않는다. 칩 전체 리셋만 `reset()`을 부른다.
 */
export class DREQLines {
  private readonly levels: boolean[] = Array(DREQChannel.DREQ_MAX).fill(false);

  /**
   * @param wake 레벨이 오른 채널을 TREQ로 기다리는 DMA 채널의 전송을 예약하는 함수
   * @param onPulse 펄스가 온 채널을 TREQ로 고른 DMA 채널의 신용을 올리는 함수
   */
  constructor(
    private readonly wake: (channel: DREQChannel) => void,
    private readonly onPulse: (channel: DREQChannel) => void,
  ) {}

  isHigh(channel: DREQChannel) {
    return this.levels[channel];
  }

  set(channel: DREQChannel, level: boolean) {
    const rose = level && !this.levels[channel];
    this.levels[channel] = level;
    if (rose) {
      this.wake(channel);
    }
  }

  /**
   * 한 사이클짜리 요청이다(PWM wrap, 데이터시트 §4.5.2.7). 레벨을 남기지 않는다.
   * DMA 채널의 신용 카운터가 센다(§2.5.3.2). 기다리는 채널이 없어도 그 신호를 고른 채널은 센다.
   */
  pulse(channel: DREQChannel) {
    this.onPulse(channel);
  }

  reset() {
    this.levels.fill(false);
  }
}
