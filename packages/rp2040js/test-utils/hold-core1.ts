import { RP2040 } from '../src/rp2040.js';

// PSM FRCE_OFF(§2.13.5). 비트 16(PROC1)이 1이면 core1은 리셋 상태로 잡혀 있다.
const PSM_FRCE_OFF = 0x40010004;
const PSM_PROC1 = 1 << 16;

/**
 * core1을 PSM으로 잡아 둔다. 가짜 bootrom을 실은 테스트가 core1이 같은 벡터로 깨어나
 * core0과 같은 스택·코드를 쓰지 않게 한다. `rp2040.reset()` 뒤에는 다시 불러야 한다.
 */
export function holdCore1(rp2040: RP2040) {
  rp2040.writeUint32(PSM_FRCE_OFF, PSM_PROC1);
}
