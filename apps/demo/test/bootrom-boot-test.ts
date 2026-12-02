// bootrom B1을 리셋부터 실행해 CHIP_RESET 검사와 BOOTSEL 판정을 확인한다(데이터시트 §2.8.1, §2.12.6, 표 192).
// - PSM_RESTART_FLAG가 서 있으면 bootrom은 flag를 지우고 safe mode의 WFI 루프(PC 0x30)에 머문다.
// - QSPI SS를 외부에서 low로 구동하면(BOOTSEL 버튼) flash 부팅을 건너뛴다. 이 경로에서 bootrom이 켠
//   클록 복구(RESUS)는 발동하지 않고 clk_sys는 PLL_SYS 48 MHz다(§2.15.5).
// - flag가 없고 SS가 high면 flash 부팅을 한다. 03h 읽기로 부트 2단계 256바이트를
//   SRAM5 끝 256바이트(0x20041f00)에 복사하고 CRC32가 맞으면 그 주소로 들어간다(§2.8.1.2, §2.8.1.3.1).
// - 같은 인스턴스에서 reset()하면 flash를 지우지 않으므로 같은 명령 수로 부트 2단계에 다시 들어간다.
// - RESETS RESET은 0x1ffffff(표 203)에서 시작한다. bootrom은 TIMER·IO_QSPI·PADS_QSPI만 리셋에서 푼다.
//   bootFromFlash()도 같은 값을 만든다.
import { Simulator } from '@cp949/rp2040js';
import { prepareChip } from './harness/chip.js';

// 리셋부터 부트 2단계 진입까지 bootrom B1은 28,078개 명령을 실행했다. 여유를 둔 상한이다.
const MAX_STEPS = 1_000_000;
// safe mode 판정에 쓰는 명령 수. bootrom은 리셋 직후 수십 개 명령 안에 CHIP_RESET을 검사한다.
const SAFE_MODE_STEPS = 100_000;

const CHIP_RESET = 0x40064008;
const HAD_PSM_RESTART = 1 << 20;
// bootrom B1 safe mode 루프: 0x30 `wfi`, 0x32 `b 0x30`
const SAFE_MODE_LOOP = [0x30, 0x32];
// bootrom이 부트 2단계를 복사하고 들어가는 주소(SRAM5)
const BOOT2_ENTRY = 0x20041f00;
const BOOT2_SIZE = 256;
// 부트 2단계 진입 때 RESETS RESET. 표 203 bit 21 TIMER, 9 PADS_QSPI, 6 IO_QSPI만 0이다.
const RESETS_RESET = 0x4000c000;
const RESET_AT_BOOT2 = 0x1ffffff & ~((1 << 21) | (1 << 9) | (1 << 6));

/** 부트 2단계 CRC32. 다항식 0x04c11db7, 반사 없음, 초깃값 0xffffffff, 최종 XOR 0이다(§2.8.1.3.1). */
function boot2Crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
    }
  }
  return crc >>> 0;
}

/** `b .` 한 명령과 CRC32를 담은 부트 2단계 이미지. 마지막 4바이트가 리틀 엔디언 CRC다. */
function createBoot2() {
  const boot2 = new Uint8Array(BOOT2_SIZE);
  boot2.set([0xfe, 0xe7]); // b .
  new DataView(boot2.buffer).setUint32(BOOT2_SIZE - 4, boot2Crc32(boot2.subarray(0, 252)), true);
  return boot2;
}

function fail(message: string): never {
  console.log(`BOOTROM BOOT TEST FAILED: ${message}`);
  process.exit(1);
}

/** 명령 하나를 실행하고 가상 시계를 그 사이클만큼 진행한다. */
function step(simulator: Simulator) {
  const { rp2040 } = simulator;
  const cycles = rp2040.core.executeInstruction();
  simulator.clock.tick((cycles * 1e9) / rp2040.clocks.frequency('sys'));
}

// debug port 리셋 뒤에는 safe mode에 머물고 flash CS를 내리지 않는다.
{
  const { simulator, mcu } = prepareChip();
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

// BOOTSEL 판정 명령 수. 판정이 없으면 첫 flash CS 하강(XIP exit sequence)은 약 5,300개 명령 뒤다.
const BOOTSEL_STEPS = 1_000_000;
// CLOCKS 클록 복구 레지스터(표 238·239)
const CLK_SYS_RESUS_CTRL = 0x40008078;
const CLK_SYS_RESUS_STATUS = 0x4000807c;

// SS를 low로 구동하면 flash에 CS를 한 번도 내리지 않고 부트 2단계에도 들어가지 않는다.
// ssPadHigh는 OUTOVER 구동만 보고 외부 구동은 보지 않는다. 그래서 bootrom이 CS를 내리는지 구분할 수 있다.
{
  const { simulator, mcu } = prepareChip();
  mcu.flash.set(createBoot2());
  mcu.qspi[1].setInputValue(false);
  for (let steps = 0; steps < BOOTSEL_STEPS; steps++) {
    step(simulator);
    if (!mcu.ioQspi.ssPadHigh) {
      fail('BOOTSEL을 누른 상태에서 bootrom이 flash CS를 내렸다');
    }
    if (mcu.core.PC === BOOT2_ENTRY) {
      fail('BOOTSEL을 누른 상태에서 부트 2단계에 들어갔다');
    }
  }
  // USB 부트는 XOSC·PLL이 꺼진 채 클록 복구를 켜고(RESUS_CTRL 0x1ff), PLL_SYS 48 MHz가 켜진 뒤 clk_sys를 옮긴다.
  // 복구가 잘못 발동하면 RESUSSED가 남고 clk_sys가 clk_ref(ROSC)가 된다. bootrom은 RESUSSED를 지우지 않는다.
  const resusCtrl = mcu.readUint32(CLK_SYS_RESUS_CTRL);
  if (resusCtrl !== 0x1ff) {
    fail(`BOOTSEL 경로에서 RESUS_CTRL이 0x${resusCtrl.toString(16)}이다 (기대 0x1ff)`);
  }
  if (mcu.readUint32(CLK_SYS_RESUS_STATUS) !== 0) {
    fail('BOOTSEL 경로에서 클록 복구가 발동했다');
  }
  const sysHz = mcu.clocks.frequency('sys');
  if (sysHz !== 48_000_000) {
    fail(`BOOTSEL 경로에서 clk_sys가 ${sysHz} Hz다 (기대 48 MHz)`);
  }
}

/** 부트 2단계 진입까지 실행하고 명령 수를 돌려준다. SRAM5에 복사한 내용도 확인한다. */
function runToBoot2(simulator: Simulator, boot2: Uint8Array, label: string) {
  const mcu = simulator.rp2040;
  let steps = 0;
  while (mcu.core.PC !== BOOT2_ENTRY) {
    if (steps++ >= MAX_STEPS) {
      fail(
        `${label}: ${MAX_STEPS}개 명령 안에 부트 2단계에 들어가지 않았다 (PC 0x${mcu.core.PC.toString(16)})`,
      );
    }
    step(simulator);
  }
  for (let index = 0; index < BOOT2_SIZE; index++) {
    if (mcu.readUint8(BOOT2_ENTRY + index) !== boot2[index]) {
      fail(`${label}: SRAM5에 복사한 부트 2단계가 flash와 다르다 (오프셋 ${index})`);
    }
  }
  const resetReg = mcu.readUint32(RESETS_RESET);
  if (resetReg !== RESET_AT_BOOT2) {
    fail(
      `${label}: 부트 2단계 진입 때 RESETS RESET이 0x${resetReg.toString(16)}이다 (기대 0x${RESET_AT_BOOT2.toString(16)})`,
    );
  }
  return steps;
}

// bootrom 없이 시작하는 bootFromFlash()도 bootrom과 같은 블록만 리셋에서 푼다
{
  const { mcu } = prepareChip();
  mcu.bootFromFlash();
  const resetReg = mcu.readUint32(RESETS_RESET);
  if (resetReg !== RESET_AT_BOOT2) {
    fail(
      `bootFromFlash() 뒤 RESETS RESET이 0x${resetReg.toString(16)}이다 (기대 0x${RESET_AT_BOOT2.toString(16)})`,
    );
  }
}

// 전원 인가 리셋 뒤에는 flash의 부트 2단계를 SRAM5로 복사해 들어간다.
// 같은 인스턴스에서 reset()하면 bootrom이 같은 명령 수로 다시 들어간다. reset()은 flash를 지우지 않는다.
{
  const { simulator, mcu } = prepareChip();
  const boot2 = createBoot2();
  mcu.flash.set(boot2);
  const steps = runToBoot2(simulator, boot2, '전원 인가 리셋');
  // 리셋을 반복해도 같은 결과인지 두 번 확인한다
  for (let round = 1; round <= 2; round++) {
    // SRAM5의 복사본을 지워 다시 진입한 것이 새로 복사한 결과인지 확인한다
    for (let offset = 0; offset < BOOT2_SIZE; offset += 4) {
      mcu.writeUint32(BOOT2_ENTRY + offset, 0);
    }
    mcu.reset();
    const stepsAfterReset = runToBoot2(simulator, boot2, `reset() ${round}회 뒤`);
    if (stepsAfterReset !== steps) {
      fail(
        `reset() ${round}회 뒤 부트 2단계 진입 명령 수가 다르다 (${steps}개, 리셋 뒤 ${stepsAfterReset}개)`,
      );
    }
  }
  console.log(
    `BOOTROM BOOT TEST PASSED. (부트 2단계 진입까지 ${steps}개 명령, reset() 뒤에도 같음)`,
  );
}

// Simulator로 실행하면 core1도 bootrom을 실행한다. core1은 wait_for_vector에서 WFE로 잠들어
// core0의 기동 절차(SIO FIFO)를 기다린다(§2.8.2). core0이 부트 2단계에 들어갈 때 core1은 bootrom 안에서 잠들어 있다.
const CORE1_CHECK_INTERVAL_MS = 50;
const CORE1_CHECK_TIMEOUT_MS = 5000;
{
  const { simulator, mcu } = prepareChip();
  mcu.flash.set(createBoot2());
  simulator.execute();
  const started = Date.now();
  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      if (mcu.core.PC === BOOT2_ENTRY) {
        clearInterval(timer);
        simulator.stop();
        resolve();
      } else if (Date.now() - started > CORE1_CHECK_TIMEOUT_MS) {
        clearInterval(timer);
        simulator.stop();
        fail(`Simulator로 ${CORE1_CHECK_TIMEOUT_MS} ms 안에 부트 2단계에 들어가지 않았다`);
      }
    }, CORE1_CHECK_INTERVAL_MS);
  });
  const core1 = mcu.cores[1];
  if (!core1.waiting || core1.PC >= 0x4000) {
    fail(
      `core1이 bootrom wait_for_vector에서 잠들어 있지 않다 (waiting ${core1.waiting}, PC 0x${core1.PC.toString(16)})`,
    );
  }
  console.log(
    `BOOTROM CORE1 CHECK PASSED. (core1이 bootrom 0x${core1.PC.toString(16)}에서 WFE로 대기)`,
  );
}

process.exit(0);
