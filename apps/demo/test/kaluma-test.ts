// Kaluma(JavaScript 런타임) UF2를 실행하고 USB CDC REPL로 명령을 보내 결과 줄을 확인한다.
// 확인 항목: REPL 평가, setTimeout 타이머, LittleFS flash 쓰기·읽기.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { ConsoleLogger, LogLevel, Simulator, USBCDC } from '@cp949/rp2040js';
import minimist from 'minimist';
import { bootromB1 } from '../bootrom.js';
import { loadUF2 } from '../load-flash.js';

const args = minimist(process.argv.slice(2), { string: ['image'] });
const imageName = args.image ?? 'kaluma.uf2';

interface Step {
  name: string;
  command: string;
  expect: string;
}

// 기대 문자열은 명령 안에서 조립한다. REPL이 되돌려 보내는 명령 줄과 결과 줄을 구분하기 위해서다.
const steps: Step[] = [
  {
    name: 'REPL 평가',
    command: "console.log('KAL'+'UMA_'+(6*7))",
    expect: 'KALUMA_42',
  },
  {
    name: 'setTimeout 타이머',
    command: "setTimeout(function(){console.log('TIMER'+'_OK')},200)",
    expect: 'TIMER_OK',
  },
  {
    // board.js가 LittleFS를 "/"에 마운트한다. Kaluma의 writeFile은 TypedArray만 받는다.
    name: 'LittleFS 쓰기·읽기',
    command:
      "var fs=require('fs');fs.writeFile('/t.bin',new Uint8Array([7,8]));" +
      "var r=fs.readFile('/t.bin');console.log('FS_'+r.length+'_'+r[1])",
    expect: 'FS_2_8',
  },
];

function fail(message: string): never {
  console.log(`\nKALUMA TEST FAILED: ${message}`);
  process.exit(1);
}

const simulator = new Simulator();
const mcu = simulator.rp2040;
mcu.loadBootrom(bootromB1);
mcu.logger = new ConsoleLogger(LogLevel.Error);

console.log(`Loading uf2 image ${imageName}`);
loadUF2(imageName, mcu);

const cdc = new USBCDC(mcu.usbCtrl);
let stepIndex = -1;
let currentLine = '';

function sendLine(text: string) {
  for (const char of text) {
    cdc.sendSerialByte(char.charCodeAt(0));
  }
  cdc.sendSerialByte('\r'.charCodeAt(0));
}

function startNextStep() {
  stepIndex++;
  if (stepIndex === steps.length) {
    console.log('\nKALUMA TEST PASSED.');
    process.exit(0);
  }
  sendLine(steps[stepIndex].command);
}

// Kaluma 터미널은 색상·커서 제어 코드를 섞어 쓴다. 문자열 비교 전에 지운다.
function stripAnsi(text: string) {
  // ESC 7·8(커서 저장·복원)과 CSI 시퀀스를 지운다.
  // oxlint-disable-next-line eslint/no-control-regex -- ESC(0x1b)로 시작하는 제어 시퀀스를 찾는다.
  return text.replace(/\x1b(?:[78]|\[[0-9;?]*[A-Za-z])/g, '');
}

function checkLine(line: string) {
  if (stepIndex < 0) {
    return;
  }
  const step = steps[stepIndex];
  if (line.includes(step.expect)) {
    console.log(`\n[통과] ${step.name}`);
    startNextStep();
  } else if (/Error\b/.test(line)) {
    fail(`${step.name}: ${line}`);
  }
}

cdc.onDeviceConnected = () => {
  // 연결 전에 나온 배너와 프롬프트는 호스트에 오지 않는다. 빈 줄로 새 프롬프트를 받는다.
  sendLine('');
};

cdc.onSerialData = (value) => {
  process.stdout.write(value);
  for (const byte of value) {
    const char = String.fromCharCode(byte);
    if (char === '\n') {
      checkLine(stripAnsi(currentLine));
      currentLine = '';
      continue;
    }
    currentLine += char;
    // 첫 프롬프트("> ")가 보이면 첫 명령을 보낸다. 프롬프트 줄은 줄바꿈 없이 끝난다.
    if (stepIndex < 0 && stripAnsi(currentLine).endsWith('> ')) {
      startNextStep();
    }
  }
};

mcu.bootFromFlash();
simulator.execute();
