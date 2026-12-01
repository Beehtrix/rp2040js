// bootrom B1을 리셋부터 실행해 CHIP_RESET 검사의 두 갈래를 확인한다(데이터시트 §2.12.6, 표 192).
// - PSM_RESTART_FLAG가 서 있으면 bootrom은 flag를 지우고 safe mode의 WFI 루프(PC 0x30)에 머문다.
// - flag가 없으면 flash 부팅을 시도한다. IO_QSPI OUTOVER로 QSPI CS를 내려 부트 2단계를 읽는다.
// flash 부팅은 CS가 처음 내려가는 시점으로 판정한다. boot2 진입까지는 확인하지 않는다.
// 이유: SPI flash 모델이 읽기 명령(0x03)을 지원하지 않아 bootrom이 boot2를 읽지 못한다.
import { ConsoleLogger, LogLevel, RP2040, Simulator } from '@cp949/rp2040js';
import { bootromB1 } from '../bootrom.js';

// 리셋부터 첫 CS 하강까지 bootrom B1은 5,296개 명령을 실행했다. 여유를 둔 상한이다.
const MAX_STEPS = 1_000_000;
// safe mode 판정에 쓰는 명령 수. bootrom은 리셋 직후 수십 개 명령 안에 CHIP_RESET을 검사한다.
const SAFE_MODE_STEPS = 100_000;

const CHIP_RESET = 0x40064008;
const HAD_PSM_RESTART = 1 << 20;
// bootrom B1 safe mode 루프: 0x30 `wfi`, 0x32 `b 0x30`
const SAFE_MODE_LOOP = [0x30, 0x32];

function fail(message: string): never {
  console.log(`BOOTROM BOOT TEST FAILED: ${message}`);
  process.exit(1);
}

/** bootrom을 넣은 새 칩을 만든다. */
function createBootedChip() {
  const simulator = new Simulator();
  const mcu: RP2040 = simulator.rp2040;
  mcu.loadBootrom(bootromB1);
  mcu.logger = new ConsoleLogger(LogLevel.Error);
  return { simulator, mcu };
}

/** 명령 하나를 실행하고 가상 시계를 그 사이클만큼 진행한다. */
function step(simulator: Simulator) {
  const { rp2040 } = simulator;
  const cycles = rp2040.core.executeInstruction();
  simulator.clock.tick((cycles * 1e9) / rp2040.clocks.frequency('sys'));
}

// debug port 리셋 뒤에는 safe mode에 머물고 flash CS를 내리지 않는다.
{
  const { simulator, mcu } = createBootedChip();
  mcu.vregAndChipReset.chipReset('debug-port');
  for (let steps = 0; steps < SAFE_MODE_STEPS; steps++) {
    step(simulator);
    if (!mcu.ioQspi.ssPadHigh) {
      fail('debug port 리셋 뒤 flash CS가 내려갔다');
    }
  }
  if (!SAFE_MODE_LOOP.includes(mcu.core.PC)) {
    fail(`debug port 리셋 뒤 safe mode 루프에 있지 않다 (PC 0x${mcu.core.PC.toString(16)})`);
  }
  const chipReset = mcu.readUint32(CHIP_RESET);
  if (chipReset !== HAD_PSM_RESTART) {
    fail(`bootrom이 PSM_RESTART_FLAG를 지우지 않았다 (CHIP_RESET 0x${chipReset.toString(16)})`);
  }
}

// 전원 인가 리셋 뒤에는 flash 부팅을 시도한다.
{
  const { simulator, mcu } = createBootedChip();
  let steps = 0;
  while (mcu.ioQspi.ssPadHigh) {
    if (steps++ >= MAX_STEPS) {
      fail(
        `${MAX_STEPS}개 명령 안에 flash CS가 내려가지 않았다 (PC 0x${mcu.core.PC.toString(16)})`,
      );
    }
    step(simulator);
  }
  console.log(`BOOTROM BOOT TEST PASSED. (flash CS 하강까지 ${steps}개 명령)`);
}

process.exit(0);
