# rp2040js

Raspberry Pi Pico(RP2040) 에뮬레이터 라이브러리.

## 설치

```sh
npm install @cp949/rp2040js
```

## 사용

```ts
import { Simulator } from '@cp949/rp2040js';
import { GDBTCPServer } from '@cp949/rp2040js/gdb-tcp-server';

const simulator = new Simulator();
// 부트 ROM과 플래시 이미지를 읽은 뒤 simulator.execute()로 실행한다.
const gdbServer = new GDBTCPServer(simulator, 3333);
```

데모와 개발 방법은 저장소 루트의 [README](../../README.md)를 본다.

## 라이선스

MIT
