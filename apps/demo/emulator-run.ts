import * as fs from 'fs';
import { Simulator } from '@cp949/rp2040js';
import { GDBTCPServer } from '@cp949/rp2040js/gdb-tcp-server';
import minimist from 'minimist';
import { bootromB1 } from './bootrom.js';
import { loadHex } from './intelhex.js';
import { bootFromFlash, loadUF2 } from './load-flash.js';

const args = minimist(process.argv.slice(2), {
  string: [
    'image', // An image to load, hex and UF2 are supported
    'expect-text', // UART0에서 기다릴 텍스트. 줄에 들어 있으면 센다.
    'expect-count', // expect-text가 나와야 하는 줄 수. 채우면 종료 코드 0으로 끝난다. 기본값은 1이다.
    'wake-gpio', // chip dormant 동안 이 GPIO 입력을 내렸다 올려 상승 에지로 깨운다.
  ],
});

const expectText: string | undefined = args['expect-text'];
const expectCount = Number(args['expect-count'] ?? 1);
// 값 없이 `--wake-gpio`만 주면 빈 문자열이고 Number('')은 0이라 GPIO0으로 오해한다. NaN으로 만들어 아래에서 막는다.
const wakeGpio =
  args['wake-gpio'] === undefined
    ? undefined
    : args['wake-gpio'] === ''
      ? NaN
      : Number(args['wake-gpio']);

// 잘못된 값은 시작할 때 막는다. NaN이나 빈 값이 조용히 통과하면 timeout까지 멈춰 원인을 찾기 어렵다.
function exitWithUsageError(message: string): never {
  console.error(message);
  process.exit(1);
}
if (!Number.isInteger(expectCount) || expectCount < 1) {
  exitWithUsageError(`--expect-count must be an integer of 1 or more: ${args['expect-count']}`);
}
if (args['expect-count'] !== undefined && expectText === undefined) {
  exitWithUsageError('--expect-count requires --expect-text');
}
if (expectText !== undefined && typeof expectText !== 'string') {
  exitWithUsageError('--expect-text can be given only once');
}

const simulator = new Simulator();
const mcu = simulator.rp2040;
mcu.loadBootrom(bootromB1);

if (wakeGpio !== undefined && (!Number.isInteger(wakeGpio) || !mcu.gpio[wakeGpio])) {
  exitWithUsageError(
    `--wake-gpio must be a GPIO number from 0 to ${mcu.gpio.length - 1}: ${args['wake-gpio']}`,
  );
}

const imageName = args.image ?? 'hello_uart.hex';

// Check the extension of the file
const extension = imageName.split('.').pop();
if (extension === 'hex') {
  // Create an array with the compiled code of blink
  // Execute the instructions from this array, one by one.
  const hex = fs.readFileSync(imageName, 'utf-8');

  console.log(`Loading hex image ${imageName}`);
  loadHex(hex, mcu.flash, 0x10000000);
} else if (extension === 'uf2') {
  console.log(`Loading uf2 image ${imageName}`);
  loadUF2(imageName, mcu);
} else {
  console.log(`Unsupported file type: ${extension}`);
  process.exit(1);
}

const gdbServer = new GDBTCPServer(simulator, 3333);
console.log(`RP2040 GDB Server ready! Listening on port ${gdbServer.port}`);

let currentLine = '';
let matchedLines = 0;
mcu.uart[0].onByte = (value) => {
  process.stdout.write(new Uint8Array([value]));

  if (!expectText) {
    return;
  }
  if (value !== 0x0a) {
    currentLine += String.fromCharCode(value);
    return;
  }
  if (currentLine.includes(expectText)) {
    matchedLines++;
    if (matchedLines >= expectCount) {
      console.log(`Expected text found ${matchedLines} time(s): "${expectText}"`);
      console.log('TEST PASSED.');
      process.exit(0);
    }
  }
  currentLine = '';
};

// dormant에서는 펌웨어가 멈추므로 외부에서 GPIO를 올려야 깨어난다(SDK sleep_goto_dormant_until_edge_high).
// Simulator는 dormant 동안 setTimeout으로 기다리므로 같은 이벤트 루프의 타이머로 확인한다.
// 깨어난 펌웨어가 확인 주기 사이에 다시 dormant에 들어가면 입력이 이미 높을 수 있다. 내렸다 올려서 상승 에지를 만든다.
if (wakeGpio !== undefined) {
  const pin = mcu.gpio[wakeGpio];
  setInterval(() => {
    if (mcu.core.dormant) {
      pin.setInputValue(false);
      pin.setInputValue(true);
    }
  }, 1);
}

bootFromFlash(simulator.rp2040);
simulator.execute();
