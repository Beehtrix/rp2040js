// zeptoforth(Forth 런타임) 커널 UF2를 실행하고 UART0 REPL로 명령을 보내 결과 줄을 확인한다.
// 확인 항목: UART 송수신, RAM 컴파일, flash 컴파일, 리셋 뒤 flash에 남은 정의.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { countWatchdogResets, imageFromArgs, prepareChip } from './harness/chip.js';
import { runRepl, type ReplStep } from './harness/repl.js';
import { createUartLink } from './harness/serial.js';

interface ZeptoforthStep extends ReplStep {
  expect: string;
  /** 이 단계를 마칠 때까지 일어나야 하는 watchdog 리셋 횟수. 생략하면 확인하지 않는다. */
  resets?: number;
}

// 기대 문자열은 명령에 나오지 않는 값으로 고른다. REPL이 명령을 에코한 줄에 결과가 이어 붙기 때문이다.
const steps: ZeptoforthStep[] = [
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

const { simulator, mcu } = prepareChip({ image: imageFromArgs('zeptoforth_kernel.uf2') });
// zeptoforth의 reboot는 watchdog을 짧게 걸어 칩을 리셋한다.
const resets = countWatchdogResets(mcu);
const link = createUartLink(mcu);

runRepl({
  name: 'ZEPTOFORTH',
  simulator,
  link,
  steps,
  errorPattern: /unable to parse|error|exception/i,
  // 보낼 바이트가 남았거나 리셋 횟수가 맞지 않으면 기대 줄과 같아 보여도 아직 이 단계의 결과가 아니다.
  match: (line, step) =>
    !link.busy &&
    (step.resets === undefined || resets.count === step.resets) &&
    line.endsWith(step.expect),
  // 부팅이 끝나면 커널이 " ok" 줄을 낸다.
  isPrompt: (line, char) => char === '\n' && line === ' ok',
  // 0x06(ACK)은 zeptoforth가 줄 처리를 마칠 때 보내는 신호다. 줄 비교에서 뺀다.
  ignoreBytes: [0x06],
});
