// pico_multicore 검사 펌웨어(test/multicore)를 bootrom부터 실행하고 UART0 출력으로 판정한다.
// 펌웨어는 항목마다 "MC PASS <이름>" 또는 "MC FAIL <이름> <설명>"을, 끝에 "MC DONE <통과>/<전체>"를 쓴다.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { ConsoleLogger, LogLevel, Simulator } from '@cp949/rp2040js';
import minimist from 'minimist';
import { bootromB1 } from '../bootrom.js';
import { loadUF2 } from '../load-flash.js';

const args = minimist(process.argv.slice(2), { string: ['image'] });
const imageName = args.image ?? 'multicore_check.uf2';
const EXPECTED_DONE = 'MC DONE 8/8';

function fail(message: string): never {
  console.log(`\nMULTICORE TEST FAILED: ${message}`);
  process.exit(1);
}

const simulator = new Simulator();
const mcu = simulator.rp2040;
mcu.loadBootrom(bootromB1);
mcu.logger = new ConsoleLogger(LogLevel.Error);

console.log(`Loading uf2 image ${imageName}`);
loadUF2(imageName, mcu);

let currentLine = '';

function checkLine(line: string) {
  if (line.startsWith('MC FAIL')) {
    fail(line);
  }
  if (line.startsWith('MC DONE')) {
    if (line !== EXPECTED_DONE) {
      fail(`${line} (기대: ${EXPECTED_DONE})`);
    }
    console.log('\nMULTICORE TEST PASSED.');
    process.exit(0);
  }
}

mcu.uart[0].onByte = (byte) => {
  process.stdout.write(String.fromCharCode(byte));
  if (byte === 0x0a) {
    checkLine(currentLine.replace(/\r$/, ''));
    currentLine = '';
    return;
  }
  currentLine += String.fromCharCode(byte);
};

// core0도 bootrom부터 실행한다. core1은 bootrom의 wait_for_vector에서 기동 절차를 기다린다.
simulator.execute();
