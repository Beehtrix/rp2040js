// zeptoforth(Forth 런타임) 커널 UF2를 실행하고 UART0 REPL로 명령을 보내 결과 줄을 확인한다.
// 확인 항목: UART 송수신, RAM 컴파일, flash 컴파일, 리셋 뒤 flash에 남은 정의.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { ConsoleLogger, LogLevel, Simulator } from '@cp949/rp2040js';
import minimist from 'minimist';
import { bootromB1 } from '../bootrom.js';
import { loadUF2 } from '../load-flash.js';

const args = minimist(process.argv.slice(2), { string: ['image'] });
const imageName = args.image ?? 'zeptoforth_kernel.uf2';

interface Step {
  name: string;
  command: string;
  expect: string;
  /** 이 단계를 마칠 때까지 일어나야 하는 watchdog 리셋 횟수. 생략하면 확인하지 않는다. */
  resets?: number;
}

// 기대 문자열은 명령에 나오지 않는 값으로 고른다. REPL이 명령을 에코한 줄에 결과가 이어 붙기 때문이다.
const steps: Step[] = [
  { name: 'REPL 평가', command: '6 7 * .', expect: ' 42  ok' },
  { name: 'RAM 컴파일', command: ': sq dup * ; 12 sq .', expect: ' 144  ok' },
  {
    name: 'flash 컴파일',
    command: 'compile-to-flash : fl 33 3 * ; compile-to-ram fl .',
    expect: ' 99  ok',
  },
  // reboot는 칩을 리셋한다. 리셋 뒤 커널이 다시 " ok"를 낸다.
  { name: '리셋', command: 'reboot', expect: ' ok', resets: 1 },
  { name: '리셋 뒤 flash 정의', command: 'fl .', expect: ' 99  ok' },
];

function fail(message: string): never {
  console.log(`\nZEPTOFORTH TEST FAILED: ${message}`);
  process.exit(1);
}

const simulator = new Simulator();
const mcu = simulator.rp2040;
mcu.loadBootrom(bootromB1);
mcu.logger = new ConsoleLogger(LogLevel.Error);

console.log(`Loading uf2 image ${imageName}`);
loadUF2(imageName, mcu);

// zeptoforth의 reboot는 watchdog을 짧게 걸어 칩을 리셋한다. 라이브러리 기본 처리기는 경고만 남기고
// 리셋하지 않으므로 여기서 칩 리셋을 연결한다. RPWatchdog은 패키지에서 내보내지 않아 필요한 필드만 적는다.
const WATCHDOG_BASE = 0x40058;
const watchdog = mcu.peripherals[WATCHDOG_BASE] as unknown as { onWatchdogTrigger: () => void };
let resets = 0;
watchdog.onWatchdogTrigger = () => {
  resets++;
  mcu.reset();
};

const uart = mcu.uart[0];
let stepIndex = -1;
let currentLine = '';
// 보낼 바이트. feedByte는 전송 속도를 흉내 내지 않으므로 한꺼번에 넣으면 32바이트 RX FIFO가 넘친다.
// 앞 바이트의 에코를 받은 뒤 다음 바이트를 보낸다.
let pending: number[] = [];

function sendNextByte() {
  const byte = pending.shift();
  if (byte !== undefined) {
    uart.feedByte(byte);
  }
}

function startNextStep() {
  stepIndex++;
  if (stepIndex === steps.length) {
    console.log('\nZEPTOFORTH TEST PASSED.');
    process.exit(0);
  }
  pending = [...steps[stepIndex].command, '\r'].map((char) => char.charCodeAt(0));
  sendNextByte();
}

function checkLine(line: string) {
  if (stepIndex < 0) {
    // 부팅이 끝나면 커널이 " ok"를 낸다
    if (line === ' ok') {
      startNextStep();
    }
    return;
  }
  const step = steps[stepIndex];
  if (/unable to parse|error|exception/i.test(line)) {
    fail(`${step.name}: ${line}`);
  }
  const resetDone = step.resets === undefined || resets === step.resets;
  if (pending.length === 0 && resetDone && line.endsWith(step.expect)) {
    console.log(`[통과] ${step.name}`);
    startNextStep();
  }
}

uart.onByte = (byte) => {
  process.stdout.write(String.fromCharCode(byte));
  if (byte === 0x0a) {
    checkLine(currentLine.replace(/\r$/, ''));
    currentLine = '';
    return;
  }
  // 0x06(ACK)은 zeptoforth가 줄 처리를 마칠 때 보내는 신호다. 비교에서 뺀다.
  if (byte !== 0x06) {
    currentLine += String.fromCharCode(byte);
  }
  sendNextByte();
};

mcu.bootFromFlash();
simulator.execute();
