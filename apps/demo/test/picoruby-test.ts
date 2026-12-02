// R2P2 PicoRuby(FemtoRuby) UF2를 실행하고 USB CDC 셸·irb로 명령을 보내 결과 줄을 확인한다.
// 확인 항목: CDC 여러 개 중 첫 CDC의 셸, Ruby 평가, sleep_ms 타이머, GPIO 출력,
// LittleFS 쓰기·읽기, watchdog 재부팅 뒤 flash에 남은 파일과 리셋 원인.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { ConsoleLogger, GPIOPinState, LogLevel, Simulator, USBCDC } from '@cp949/rp2040js';
import minimist from 'minimist';
import { bootromB1 } from '../bootrom.js';
import { loadUF2 } from '../load-flash.js';

const args = minimist(process.argv.slice(2), { string: ['image'] });
const imageName = args.image ?? 'picoruby.uf2';

interface Step {
  name: string;
  command: string;
  /** 기다릴 결과 줄. 생략하면 다음 프롬프트만 기다린다. */
  expect?: string;
  /** 기대 줄을 받은 뒤 호스트 쪽 상태를 확인한다. 실패 사유를 돌려주면 테스트가 실패한다. */
  check?: () => string | undefined;
}

const LED_PIN = 25;
const SLEEP_MS = 100;

// 기대 줄은 명령 줄과 같지 않게 고른다. 줄 편집기가 입력을 프롬프트와 함께 다시 그리기 때문이다.
const steps: Step[] = [
  { name: 'irb 진입', command: 'irb' },
  { name: 'Ruby 평가', command: 'puts "RB_#{6*7}"', expect: 'RB_42' },
  {
    name: 'sleep_ms 타이머',
    command: `sleep_ms ${SLEEP_MS}; puts "T_" + "OK"`,
    expect: 'T_OK',
    check: () => {
      const elapsedMs = (simulator.clock.nanos - sentAt) / 1e6;
      return elapsedMs >= SLEEP_MS ? undefined : `시뮬레이션 시간이 ${elapsedMs} ms만 지났다`;
    },
  },
  {
    name: 'GPIO 출력',
    command: `g = GPIO.new(${LED_PIN}, GPIO::OUT); g.write(1); puts "G_#{g.read}"`,
    expect: 'G_1',
    check: () =>
      mcu.gpio[LED_PIN].value === GPIOPinState.High ? undefined : `GPIO${LED_PIN}이 high가 아니다`,
  },
  {
    // R2P2는 flash의 LittleFS를 "/"에 둔다. FemtoRuby의 File.read는 빈 문자열을 돌려줘서 인스턴스 read를 쓴다.
    name: 'LittleFS 쓰기·읽기',
    command:
      'f = File.open("/home/t.txt", "w"); f.write("ab" + "cd"); f.close; ' +
      'f = File.open("/home/t.txt", "r"); s = f.read; f.close; puts "R_#{s}"',
    expect: 'R_abcd',
  },
  {
    // watchdog_reboot(0, 0, 10)으로 칩을 리셋한다. 다시 부팅하면 셸이 새로 뜬다.
    name: 'watchdog 재부팅',
    command: 'Watchdog.reboot(10)',
    expect: 'Starting shell...',
    check: () => (resets === 1 ? undefined : `watchdog 리셋 횟수가 ${resets}이다`),
  },
  { name: '재부팅 뒤 파일', command: 'cat /home/t.txt', expect: 'abcd' },
  { name: '재부팅 뒤 irb 진입', command: 'irb' },
  {
    // WATCHDOG.REASON을 읽는다(pico-sdk watchdog_caused_reboot).
    name: '리셋 원인',
    command: 'puts "C_#{Watchdog.caused_reboot?}"',
    expect: 'C_true',
  },
];

function fail(message: string): never {
  console.log(`\nPICORUBY TEST FAILED: ${message}`);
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
let sentAt = 0;
/** 현재 단계의 기대 줄을 받았다. 이제 다음 프롬프트를 기다린다. */
let matched = false;
/** 명령을 보낸 뒤 줄바꿈을 받았다. 명령을 보내기 전의 프롬프트를 다음 프롬프트로 보지 않는다. */
let sawNewline = false;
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
    console.log('\nPICORUBY TEST PASSED.');
    process.exit(0);
  }
  const step = steps[stepIndex];
  matched = step.expect === undefined;
  sawNewline = false;
  sentAt = simulator.clock.nanos;
  sendLine(step.command);
}

function checkLine(line: string) {
  if (stepIndex < 0 || matched) {
    return;
  }
  const step = steps[stepIndex];
  if (line === step.expect) {
    const problem = step.check?.();
    if (problem) {
      fail(`${step.name}: ${problem}`);
    }
    console.log(`\n[통과] ${step.name}`);
    matched = true;
  } else if (/Error\b|error:|command not found/.test(line)) {
    fail(`${step.name}: ${line}`);
  }
}

/** 줄 편집기의 커서 이동·지우기 escape sequence를 뺀다. */
function stripAnsi(text: string) {
  // oxlint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

cdc.onSerialData = (value) => {
  process.stdout.write(value);
  for (const byte of value) {
    const char = String.fromCharCode(byte);
    if (char === '\n') {
      checkLine(stripAnsi(currentLine).replace(/\r$/, ''));
      currentLine = '';
      sawNewline = true;
      continue;
    }
    currentLine += char;
    // 셸("$> ")이나 irb("irb> ") 프롬프트가 새로 뜨면 다음 명령을 보낸다.
    // 부팅 중 "Press 's' to skip" 대기에 입력이 들어가면 시작 스크립트를 건너뛰므로 첫 명령도 프롬프트 뒤에 보낸다.
    // 프롬프트 뒤의 escape sequence가 끝날 때마다 같은 줄이 다시 프롬프트로 보이므로, 공백이 막 들어온 때만 본다.
    // 셸과 irb가 시작할 때 묻는 터미널 상태(DSR, ESC[5n)에는 답하지 않는다. 답하면 커서 위치를 계속 묻는 모드로 바뀐다.
    const ready = stepIndex < 0 || (matched && sawNewline);
    if (char === ' ' && ready) {
      const visible = stripAnsi(currentLine);
      if (visible === '$> ' || visible === 'irb> ') {
        if (stepIndex >= 0 && steps[stepIndex].expect === undefined) {
          console.log(`\n[통과] ${steps[stepIndex].name}`);
        }
        startNextStep();
      }
    }
  }
};

mcu.bootFromFlash();
simulator.execute();
