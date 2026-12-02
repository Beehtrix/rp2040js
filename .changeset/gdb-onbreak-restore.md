---
'@cp949/rp2040js': patch
---

`GDBServer`가 마지막 연결을 끊을 때 `rp2040.onBreak`를 연결 전 값으로 되돌린다.

- 수정 전: 연결을 끊은 뒤에도 서버의 `onBreak`가 남아 BKPT마다 `target.stop()`을 불렀다. 사용자가 둔 `onBreak`는 다시 불리지 않았다.
- 수정 후: 첫 연결을 받을 때 기존 `onBreak`를 저장하고, 연결이 모두 끊기면 복원한다. 연결이 남아 있는 동안은 서버의 `onBreak`를 유지한다.
