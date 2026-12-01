// bootrom의 flash_range_erase·flash_range_program 경로로 SSI flash 쓰기·지우기를 확인한다.
// 펌웨어를 실행하지 않고 함수를 직접 호출한다. pico-sdk의 hardware_flash가 하는 순서와 같다:
// connect_internal_flash → flash_exit_xip → flash_range_erase → flash_range_program.
import { ConsoleLogger, LogLevel, RP2040, Simulator } from '@cp949/rp2040js';
import { bootromB1 } from '../bootrom.js';

const XIP_BASE = 0x10000000;
const RAM_BASE = 0x20000000;
const RETURN_ADDRESS = RAM_BASE; // `b .` 한 칸. 함수가 돌아오면 여기서 멈춘다
const DATA_ADDRESS = RAM_BASE + 0x1000;

const BLOCK_SIZE = 1 << 16;
const BLOCK_CMD_64K = 0xd8;
const FLASH_OFFSET = 0x30000;

function code(a: string, b: string) {
  return a.charCodeAt(0) | (b.charCodeAt(0) << 8);
}

const simulator = new Simulator();
const mcu: RP2040 = simulator.rp2040;
mcu.loadBootrom(bootromB1);
mcu.logger = new ConsoleLogger(LogLevel.Error);
mcu.writeUint16(RETURN_ADDRESS, 0xe7fe);

/** Thumb 함수를 호출하고 돌아올 때까지 실행한다. 반환값은 r0다. */
function call(functionAddress: number, ...args: number[]) {
  const { core } = mcu;
  args.forEach((value, index) => {
    core.registers[index] = value;
  });
  core.registers[13] = RAM_BASE + 0x10000;
  core.registers[14] = RETURN_ADDRESS | 1;
  core.PC = functionAddress & ~1;
  for (let steps = 0; core.PC !== RETURN_ADDRESS; steps++) {
    if (steps > 50_000_000) {
      throw new Error(`함수 0x${functionAddress.toString(16)}가 끝나지 않는다`);
    }
    const cycles = core.executeInstruction();
    simulator.clock.tick((cycles * 1e9) / mcu.clocks.frequency('sys'));
  }
  return core.registers[0];
}

function romFunction(name: string) {
  const table = mcu.readUint16(0x14);
  const lookup = mcu.readUint16(0x18);
  const address = call(lookup, table, code(name[0], name[1]));
  if (!address) {
    throw new Error(`bootrom 함수 ${name}을 찾지 못했다`);
  }
  return address;
}

function expectEqual(actual: number, expected: number, message: string) {
  if (actual !== expected) {
    console.log(
      `FLASH WRITE TEST FAILED: ${message} (실제 0x${actual.toString(16)}, 기대 0x${expected.toString(16)})`,
    );
    process.exit(1);
  }
}

// 지우기 대상 구간을 0으로 채우고 앞뒤 블록은 0x11로 표시한다
mcu.flash.fill(0x11, FLASH_OFFSET - BLOCK_SIZE, FLASH_OFFSET + 2 * BLOCK_SIZE);
mcu.flash.fill(0x00, FLASH_OFFSET, FLASH_OFFSET + BLOCK_SIZE);

call(romFunction('IF')); // connect_internal_flash
call(romFunction('EX')); // flash_exit_xip
call(romFunction('RE'), FLASH_OFFSET, BLOCK_SIZE, BLOCK_SIZE, BLOCK_CMD_64K); // flash_range_erase

expectEqual(mcu.flash[FLASH_OFFSET - 1], 0x11, '지우기가 앞 블록을 건드렸다');
expectEqual(mcu.flash[FLASH_OFFSET], 0xff, '블록 시작이 지워지지 않았다');
expectEqual(mcu.flash[FLASH_OFFSET + BLOCK_SIZE - 1], 0xff, '블록 끝이 지워지지 않았다');
expectEqual(mcu.flash[FLASH_OFFSET + BLOCK_SIZE], 0x11, '지우기가 뒤 블록을 건드렸다');

// 256바이트 페이지 두 개를 쓴다
const pageCount = 2;
for (let index = 0; index < pageCount * 256; index++) {
  mcu.writeUint8(DATA_ADDRESS + index, (index * 7 + 3) & 0xff);
}
call(romFunction('RP'), FLASH_OFFSET, DATA_ADDRESS, pageCount * 256); // flash_range_program

for (let index = 0; index < pageCount * 256; index++) {
  expectEqual(mcu.flash[FLASH_OFFSET + index], (index * 7 + 3) & 0xff, `flash[${index}]`);
}
expectEqual(mcu.flash[FLASH_OFFSET + pageCount * 256], 0xff, '쓴 범위 뒤는 지워진 채여야 한다');

// XIP 창은 같은 flash 배열을 읽는다
const word = mcu.readUint32(XIP_BASE + FLASH_OFFSET);
expectEqual(word, mcu.flashView.getUint32(FLASH_OFFSET, true), 'XIP 읽기가 flash 배열과 다르다');
call(romFunction('FC')); // flash_flush_cache

console.log('FLASH WRITE TEST PASSED.');
process.exit(0);
