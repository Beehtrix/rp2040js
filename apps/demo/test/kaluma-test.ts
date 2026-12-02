// Kaluma(JavaScript 런타임) UF2를 실행하고 USB CDC REPL로 명령을 보내 결과 줄을 확인한다.
// 확인 항목: REPL 평가, setTimeout 타이머, LittleFS flash 쓰기·읽기.
// 시간 제한은 두지 않는다. 다른 통합 테스트처럼 `timeout`과 함께 실행한다.
import { imageFromArgs, prepareChip } from './harness/chip.js';
import { runRepl, type ReplStep } from './harness/repl.js';
import { createUsbCdcLink } from './harness/serial.js';

// 기대 문자열은 명령 안에서 조립한다. REPL이 되돌려 보내는 명령 줄과 결과 줄을 구분하기 위해서다.
const steps: ReplStep[] = [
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

const { simulator, mcu } = prepareChip({ image: imageFromArgs('kaluma.uf2') });

runRepl({
  name: 'KALUMA',
  simulator,
  link: createUsbCdcLink(mcu),
  steps,
  errorPattern: /Error\b/,
  // 첫 프롬프트("> ")가 보이면 첫 명령을 보낸다. 프롬프트 줄은 줄바꿈 없이 끝난다.
  isPrompt: (line) => line.endsWith('> '),
  // 연결 전에 나온 배너와 프롬프트는 호스트에 오지 않는다. 빈 줄로 새 프롬프트를 받는다.
  onConnected: (link) => link.sendLine(''),
});
