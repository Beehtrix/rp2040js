// 펌웨어 REPL 통합 테스트의 실행기. 시리얼 줄을 모아 단계마다 명령을 보내고 기대 줄을 기다린다.
// 끝나면 `process.exit`로 종료한다. 통과는 코드 0, 실패는 코드 1이다.
// 시간 제한은 두지 않는다. 테스트는 외부 `timeout`과 함께 실행한다.
import { Simulator } from '@cp949/rp2040js';
import type { SerialLink } from './serial.js';

export interface ReplStep {
  /** 통과·실패 메시지에 쓰는 단계 이름 */
  name: string;

  /** 장치로 보낼 명령. 어댑터가 줄 끝 문자를 붙인다. */
  command: string;

  /**
   * 기다릴 결과 줄.
   * 생략하면 다음 프롬프트만 기다린다. `advance: 'prompt'`에서만 생략할 수 있다.
   */
  expect?: string;

  /**
   * 기대 줄을 받은 뒤 실행하는 호스트 쪽 상태 확인.
   * 실패 사유를 돌려주면 테스트가 실패한다.
   */
  check?: () => string | undefined;
}

export interface ReplOptions<S extends ReplStep = ReplStep> {
  /** 종료 문구의 접두어. 'KALUMA'이면 `KALUMA TEST PASSED.`와 `KALUMA TEST FAILED: ...`를 쓴다. */
  name: string;

  /** 부팅하고 실행할 시뮬레이터 */
  simulator: Simulator;

  /** 펌웨어와 시리얼 줄을 주고받는 어댑터 */
  link: SerialLink;

  /** 순서대로 실행할 단계 */
  steps: S[];

  /** 기대 줄보다 먼저 이 패턴에 맞는 줄이 오면 실패로 보는 정규식. 하네스에 기본값은 없다. */
  errorPattern: RegExp;

  /**
   * 다음 단계로 넘어가는 시점. 기본은 'match'다.
   * - 'match': 기대 줄을 받는 즉시 다음 명령을 보낸다. 모든 단계에 `expect`가 있어야 한다.
   * - 'prompt': 기대 줄을 받고 줄바꿈이 지난 뒤 프롬프트가 보이면 보낸다.
   */
  advance?: 'match' | 'prompt';

  /** 줄이 단계의 기대 줄인지 판정하는 함수. 기본은 `line.includes(step.expect)`다. */
  match?: (line: string, step: S) => boolean;

  /**
   * 지금까지 받은 줄이 프롬프트인지 판정하는 함수.
   * 첫 명령을 보낼 때와, `advance: 'prompt'`에서 다음 명령을 보낼 때 부른다.
   * `visibleLine`은 ANSI를 뺀 현재 줄이고, `lastChar`는 방금 받은 글자다.
   * 줄이 끝나는 `'\n'`에서도 한 번 부른다. 이때 `visibleLine`은 끝의 `\r`을 뺀 완성된 줄이다.
   */
  isPrompt: (visibleLine: string, lastChar: string) => boolean;

  /** 줄에 넣지 않을 바이트. 시리얼 출력에는 그대로 쓴다. 제어 문자 신호를 줄 비교에서 뺄 때 쓴다. */
  ignoreBytes?: readonly number[];

  /**
   * 호스트가 장치를 열었을 때 부르는 함수.
   * 연결 전에 나온 배너 때문에 프롬프트를 다시 받아야 할 때 쓴다.
   */
  onConnected?: (link: SerialLink) => void;

  /** 단계의 명령을 보내기 직전에 부르는 함수. 단계의 시작 시각을 기록할 때 쓴다. */
  onStepStart?: (step: S) => void;
}

/**
 * 색상·커서 제어 코드를 지운다. ESC 7·8(커서 저장·복원)과 CSI 시퀀스가 대상이다.
 * 터미널을 쓰는 펌웨어가 줄 사이에 섞어 보내서 문자열 비교 전에 지운다.
 */
export function stripAnsi(text: string) {
  // oxlint-disable-next-line eslint/no-control-regex -- ESC(0x1b)로 시작하는 제어 시퀀스를 찾는다.
  return text.replace(/\x1b(?:[78]|\[[0-9;?]*[A-Za-z])/g, '');
}

/**
 * 칩을 `bootFromFlash()`로 부팅하고 실행을 시작한다. 시작한 뒤 반환한다.
 * 단계의 끝은 이후 이벤트 루프에서 `process.exit`가 맡는다.
 * 프롬프트가 있는 REPL 펌웨어를 전제한다.
 */
export function runRepl<S extends ReplStep>(options: ReplOptions<S>): void {
  const {
    name,
    simulator,
    link,
    steps,
    errorPattern,
    isPrompt,
    ignoreBytes = [],
    onConnected,
    onStepStart,
  } = options;
  const advance = options.advance ?? 'match';
  const match = options.match ?? ((line, step) => line.includes(step.expect ?? ''));

  let stepIndex = -1;
  let currentLine = '';
  // 현재 단계의 기대 줄을 받았다. `advance: 'prompt'`에서는 이제 다음 프롬프트를 기다린다.
  let matched = false;
  // 명령을 보낸 뒤 줄바꿈을 받았다. 명령을 보내기 전의 프롬프트를 다음 프롬프트로 보지 않는다.
  let sawNewline = false;

  function fail(message: string): never {
    console.log(`\n${name} TEST FAILED: ${message}`);
    process.exit(1);
  }

  function startNextStep() {
    stepIndex++;
    if (stepIndex === steps.length) {
      console.log(`\n${name} TEST PASSED.`);
      process.exit(0);
    }
    const step = steps[stepIndex];
    matched = step.expect === undefined;
    sawNewline = false;
    onStepStart?.(step);
    link.sendLine(step.command);
  }

  function checkLine(line: string) {
    if (stepIndex < 0 || matched) {
      return;
    }
    const step = steps[stepIndex];
    if (match(line, step)) {
      const problem = step.check?.();
      if (problem) {
        fail(`${step.name}: ${problem}`);
      }
      console.log(`\n[통과] ${step.name}`);
      matched = true;
      if (advance === 'match') {
        startNextStep();
      }
    } else if (errorPattern.test(line)) {
      fail(`${step.name}: ${line}`);
    }
  }

  // 'match'는 기대 줄로만 다음 단계로 넘어간다. expect가 없는 단계는 영원히 멈추므로 시작 전에 막는다.
  const stepWithoutExpect = steps.find((step) => step.expect === undefined);
  if (advance === 'match' && stepWithoutExpect) {
    fail(`${stepWithoutExpect.name}: advance가 'match'이면 expect가 필요하다`);
  }

  // 프롬프트를 봤다. expect가 없는 단계는 여기서 통과로 보고 다음 단계로 간다.
  function promptSeen() {
    if (stepIndex >= 0 && steps[stepIndex].expect === undefined) {
      console.log(`\n[통과] ${steps[stepIndex].name}`);
    }
    startNextStep();
  }

  function promptExpected() {
    return stepIndex < 0 || (advance === 'prompt' && matched && sawNewline);
  }

  link.listen({
    onConnected: onConnected ? () => onConnected(link) : undefined,
    onData(bytes) {
      process.stdout.write(bytes);
      for (const byte of bytes) {
        const char = String.fromCharCode(byte);
        if (char === '\n') {
          const visibleLine = stripAnsi(currentLine).replace(/\r$/, '');
          // 이 줄이 끝나기 전의 상태로 판정한다. 방금 받은 기대 줄 자체를 프롬프트로 보지 않기 위해서다.
          const expectsPrompt = promptExpected();
          sawNewline = true;
          checkLine(visibleLine);
          currentLine = '';
          // 줄바꿈 표시를 먼저 올려야 `promptSeen`이 시작한 새 단계의 초기화를 덮어쓰지 않는다.
          if (expectsPrompt && isPrompt(visibleLine, char)) {
            promptSeen();
          }
          continue;
        }
        if (ignoreBytes.includes(byte)) {
          continue;
        }
        currentLine += char;
        if (promptExpected() && isPrompt(stripAnsi(currentLine), char)) {
          promptSeen();
        }
      }
    },
  });

  simulator.rp2040.bootFromFlash();
  simulator.execute();
}
