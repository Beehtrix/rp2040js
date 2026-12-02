export type AlarmCallback = () => void;

export interface IAlarm {
  /**
   * 지금부터 deltaNanos 뒤에 울리도록 예약한다.
   * 같은 시각의 알람은 schedule 호출 순서대로 울린다. 이미 예약된 알람을 다시 예약하면 같은 시각 알람들의 맨 뒤로 간다.
   * DMA 채널은 이 순서에 기대어 같은 시각에 번갈아 전송한다.
   */
  schedule(deltaNanos: number): void;
  cancel(): void;
}

export interface IClock {
  readonly nanos: number;

  createAlarm(callback: AlarmCallback): IAlarm;
}
