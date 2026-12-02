// mcujs(JavaScript 런타임) UF2를 실행하고 USB CDC REPL로 명령을 보내 결과 줄을 확인한다.
// 확인 항목: REPL 평가, setTimeout 타이머, GPIO 출력, FAT 파일 쓰기·읽기, 재부팅 뒤 index.js 자동 실행.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { ConsoleLogger, GPIOPinState, LogLevel, Simulator, USBCDC } from '@cp949/rp2040js';
import minimist from 'minimist';
import { bootromB1 } from '../bootrom.js';
import { loadUF2 } from '../load-flash.js';

const args = minimist(process.argv.slice(2), { string: ['image'] });
const imageName = args.image ?? 'mcujs.uf2';

interface Step {
  name: string;
  command: string;
  expect: string;
  /** 기대 줄을 받은 뒤 호스트 쪽 상태를 확인한다. 실패 사유를 돌려주면 테스트가 실패한다. */
  check?: () => string | undefined;
}

const LED_PIN = 25;

// 기대 문자열은 명령 안에서 조립한다. REPL이 되돌려 보내는 명령 줄과 결과 줄을 구분하기 위해서다.
const steps: Step[] = [
  {
    name: 'REPL 평가',
    command: "console.log('MCU'+'JS_'+(6*7))",
    expect: 'MCUJS_42',
  },
  {
    name: 'setTimeout 타이머',
    command: "setTimeout(()=>console.log('TIMER'+'_OK'),200)",
    expect: 'TIMER_OK',
  },
  {
    name: 'GPIO 출력',
    command: `GPIO.init(${LED_PIN},GPIO.OUTPUT);GPIO.set(${LED_PIN},true);console.log('GP'+'IO_'+GPIO.get(${LED_PIN}))`,
    expect: 'GPIO_true',
    check: () =>
      mcu.gpio[LED_PIN].value === GPIOPinState.High ? undefined : `GPIO${LED_PIN}이 high가 아니다`,
  },
  {
    // mcujs는 flash의 FAT 파일시스템을 "/"에 둔다.
    name: 'FAT 쓰기·읽기',
    command:
      "var fs=require('fs');fs.writeFileSync('/t.txt','ab'+'cd');console.log('FS_'+fs.readFileSync('/t.txt'))",
    expect: 'FS_abcd',
  },
  {
    name: 'index.js 쓰기',
    command:
      "fs.writeFileSync('/index.js',\"console.log('BO'+'OT_OK')\");console.log('IDX_'+fs.existsSync('/index.js'))",
    expect: 'IDX_true',
  },
  {
    // .usbreset은 watchdog으로 칩을 리셋한다. 다시 부팅하면 flash에 남은 index.js를 실행한다.
    name: '재부팅 뒤 index.js 실행',
    command: '.usbreset',
    expect: 'BOOT_OK',
    check: () => (resets === 1 ? undefined : `watchdog 리셋 횟수가 ${resets}이다`),
  },
];

function fail(message: string): never {
  console.log(`\nMCUJS TEST FAILED: ${message}`);
  process.exit(1);
}

const simulator = new Simulator();
const mcu = simulator.rp2040;
mcu.loadBootrom(bootromB1);
mcu.logger = new ConsoleLogger(LogLevel.Error);

console.log(`Loading uf2 image ${imageName}`);
loadUF2(imageName, mcu);

// 기본 처리기(RP2040.reset())를 감싸 리셋 횟수만 센다.
const defaultWatchdogTrigger = mcu.watchdog.onWatchdogTrigger;
let resets = 0;
mcu.watchdog.onWatchdogTrigger = () => {
  resets++;
  defaultWatchdogTrigger();
};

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
    console.log('\nMCUJS TEST PASSED.');
    process.exit(0);
  }
  sendLine(steps[stepIndex].command);
}

function checkLine(line: string) {
  if (stepIndex < 0) {
    return;
  }
  const step = steps[stepIndex];
  if (line.includes(step.expect)) {
    const problem = step.check?.();
    if (problem) {
      fail(`${step.name}: ${problem}`);
    }
    console.log(`\n[통과] ${step.name}`);
    startNextStep();
  } else if (/Error\b/.test(line)) {
    fail(`${step.name}: ${line}`);
  }
}

cdc.onSerialData = (value) => {
  process.stdout.write(value);
  for (const byte of value) {
    const char = String.fromCharCode(byte);
    if (char === '\n') {
      checkLine(currentLine.replace(/\r$/, ''));
      currentLine = '';
      continue;
    }
    currentLine += char;
    // CDC를 처음 열면 배너와 프롬프트("> ")가 온다. 첫 프롬프트를 받으면 첫 명령을 보낸다.
    if (stepIndex < 0 && currentLine.endsWith('> ')) {
      startNextStep();
    }
  }
};

mcu.bootFromFlash();
simulator.execute();
