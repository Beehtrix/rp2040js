import type { DebugPort } from '../debug-control.js';

export interface IGDBTarget {
  readonly executing: boolean;
  /** 서버가 칩을 다루는 접점. 코어 멈춤, 단계 실행, BKPT 알림, 메모리 접근이 여기를 지난다. */
  readonly debug: DebugPort;

  execute(): void;
  stop(): void;
}
