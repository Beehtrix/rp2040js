// mcujs(JavaScript 런타임) UF2를 실행하고 USB CDC REPL로 명령을 보내 결과 줄을 확인한다.
// 확인 항목: REPL 평가, setTimeout 타이머, GPIO 출력, FAT 파일 쓰기·읽기, 재부팅 뒤 index.js 자동 실행.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { GPIOPinState } from '@cp949/rp2040js';
import { countWatchdogResets, imageFromArgs, prepareChip } from './harness/chip.js';
import { runRepl, type ReplStep } from './harness/repl.js';
import { createUsbCdcLink } from './harness/serial.js';

const LED_PIN = 25;

// 기대 문자열은 명령 안에서 조립한다. REPL이 되돌려 보내는 명령 줄과 결과 줄을 구분하기 위해서다.
const steps: ReplStep[] = [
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
    check: () => (resets.count === 1 ? undefined : `watchdog 리셋 횟수가 ${resets.count}이다`),
  },
];

const { simulator, mcu } = prepareChip({ image: imageFromArgs('mcujs.uf2') });
const resets = countWatchdogResets(mcu);

runRepl({
  name: 'MCUJS',
  simulator,
  link: createUsbCdcLink(mcu),
  steps,
  errorPattern: /Error\b/,
  // CDC를 처음 열면 배너와 프롬프트("> ")가 온다. 첫 프롬프트를 받으면 첫 명령을 보낸다.
  isPrompt: (line) => line.endsWith('> '),
});
