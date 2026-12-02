// R2P2 PicoRuby(FemtoRuby) UF2를 실행하고 USB CDC 셸·irb로 명령을 보내 결과 줄을 확인한다.
// 확인 항목: CDC 여러 개 중 첫 CDC의 셸, Ruby 평가, sleep_ms 타이머, GPIO 출력,
// LittleFS 쓰기·읽기, watchdog 재부팅 뒤 flash에 남은 파일과 리셋 원인.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { GPIOPinState } from '@cp949/rp2040js';
import { countWatchdogResets, imageFromArgs, prepareChip } from './harness/chip.js';
import { runRepl, type ReplStep } from './harness/repl.js';
import { createUsbCdcLink } from './harness/serial.js';

const LED_PIN = 25;
const SLEEP_MS = 100;

// 기대 줄은 명령 줄과 같지 않게 고른다. 줄 편집기가 입력을 프롬프트와 함께 다시 그리기 때문이다.
const steps: ReplStep[] = [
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
    check: () => (resets.count === 1 ? undefined : `watchdog 리셋 횟수가 ${resets.count}이다`),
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

const { simulator, mcu } = prepareChip({ image: imageFromArgs('picoruby.uf2') });
const resets = countWatchdogResets(mcu);
// 현재 단계의 명령을 보낸 시뮬레이션 시각. sleep_ms 단계가 경과 시간을 확인할 때 쓴다.
let sentAt = 0;

runRepl({
  name: 'PICORUBY',
  simulator,
  link: createUsbCdcLink(mcu),
  steps,
  errorPattern: /Error\b|error:|command not found/,
  // 줄 편집기가 입력을 프롬프트와 함께 다시 그리므로 기대 줄과 완전히 같은 줄만 결과로 본다.
  match: (line, step) => line === step.expect,
  advance: 'prompt',
  // 셸("$> ")이나 irb("irb> ") 프롬프트가 새로 뜨면 다음 명령을 보낸다.
  // 부팅 중 "Press 's' to skip" 대기에 입력이 들어가면 시작 스크립트를 건너뛴다.
  // 그래서 첫 명령도 프롬프트 뒤에 보낸다.
  // 프롬프트 뒤의 escape sequence가 끝날 때마다 같은 줄이 다시 프롬프트로 보인다.
  // 그래서 공백이 막 들어온 때만 본다.
  // 셸과 irb가 시작할 때 묻는 터미널 상태(DSR, ESC[5n)에는 답하지 않는다.
  // 답하면 커서 위치를 계속 묻는 모드로 바뀐다.
  isPrompt: (line, char) => char === ' ' && (line === '$> ' || line === 'irb> '),
  onStepStart: () => {
    sentAt = simulator.clock.nanos;
  },
});
