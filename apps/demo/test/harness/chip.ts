// 통합 테스트가 칩을 준비하는 순서를 한 곳에 둔다.
// 순서: `Simulator` 생성, bootrom 적재, 로거 설정, UF2 이미지 적재.
import { ConsoleLogger, LogLevel, RP2040, Simulator } from '@cp949/rp2040js';
import minimist from 'minimist';
import { bootromB1 } from '../../bootrom.js';
import { loadUF2 } from '../../load-flash.js';

export interface PreparedChip {
  /** 실행을 맡는 시뮬레이터 */
  simulator: Simulator;

  /** `simulator`가 가진 RP2040 칩 */
  mcu: RP2040;
}

export interface PrepareChipOptions {
  /** 적재할 UF2 파일 이름. 없으면 flash를 비워 둔다. */
  image?: string;
  /**
   * 칩의 로거 수준. 기본은 `LogLevel.Error`다.
   * `null`이면 로거를 바꾸지 않고 칩의 기본 로거(Debug)를 그대로 둔다.
   */
  logLevel?: LogLevel | null;
}

/** `--image` 인자의 값을 돌려준다. 없으면 `defaultImage`다. 상대 경로는 `apps/demo` 기준이다. */
export function imageFromArgs(defaultImage: string) {
  const args = minimist(process.argv.slice(2), { string: ['image'] });
  return (args.image as string | undefined) ?? defaultImage;
}

/** bootrom을 적재한 칩을 만들고, `image`가 있으면 UF2를 flash에 적재한다. 부팅은 하지 않는다. */
export function prepareChip(options: PrepareChipOptions = {}): PreparedChip {
  const { image, logLevel = LogLevel.Error } = options;
  const simulator = new Simulator();
  const mcu = simulator.rp2040;
  mcu.loadBootrom(bootromB1);
  if (logLevel !== null) {
    mcu.logger = new ConsoleLogger(logLevel);
  }
  if (image !== undefined) {
    console.log(`Loading uf2 image ${image}`);
    loadUF2(image, mcu);
  }
  return { simulator, mcu };
}

/**
 * watchdog 리셋 횟수를 센다. 기본 처리기(`RP2040.reset()`)를 감싼다. 리셋 동작은 그대로다.
 * `prepareChip()` 뒤, 부팅 전에 부른다.
 * 리셋 횟수를 `count`에 담은 객체를 돌려준다.
 */
export function countWatchdogResets(mcu: RP2040) {
  const defaultWatchdogTrigger = mcu.watchdog.onWatchdogTrigger;
  const counter = { count: 0 };
  mcu.watchdog.onWatchdogTrigger = () => {
    counter.count++;
    defaultWatchdogTrigger();
  };
  return counter;
}
