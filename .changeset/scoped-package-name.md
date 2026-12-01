---
'@cp949/rp2040js': major
---

패키지를 `@cp949/rp2040js` 이름으로 게시한다. `rp2040js` `1.4.3`에서 갈라진 포크다. 공개 API와 진입점은 같다.

`rp2040js`에서 옮겨 오는 코드는 설치 이름과 import 경로를 바꾼다.

```sh
npm uninstall rp2040js
npm install @cp949/rp2040js
```

```js
import { Simulator } from '@cp949/rp2040js';
import { GDBTCPServer } from '@cp949/rp2040js/gdb-tcp-server';
```
