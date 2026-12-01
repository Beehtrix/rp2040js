---
'@cp949/rp2040js': patch
---

PIO 멈춤 취소 경로와 autopull 중 PULL 동작을 데이터시트에 맞춘다(이슈 #30).

- 수정: `CTRL.SM_RESTART`가 멈춘 명령의 `EXECCTRL.EXEC_STALLED`와 해당 머신의 FDEBUG `TXSTALL`·`RXSTALL` 래치를 지운다. 이전에는 `EXEC_STALLED`가 1로 남고 FDEBUG를 W1C로 지운 뒤에도 `TXSTALL`이 다시 세워졌다(§3.5.7).
- 수정: `SMx_INSTR` 쓰기가 멈춘 명령을 취소하고 새 명령으로 대체한다. 멈춘 INSTR 위에 NOP을 쓰면 `EXEC_STALLED`가 풀리고, 이후 TX 쓰기가 취소된 PULL로 소비되지 않는다(§3.5.7).
- 수정: FJOIN 변경처럼 CPU의 FIFO 접근 없이 멈춤이 풀려도 `TXSTALL`·`RXSTALL` 래치를 지운다. 이전에는 RX를 읽을 때까지 `RXSTALL`을 W1C로 지울 수 없었다.
- 수정: autopull이 켜져 있으면 OSR이 가득 찬 동안 `PULL`은 IfEmpty 비트와 관계없이 no-op이다. 이전에는 IfEmpty 0인 `PULL`이 OSR의 데이터를 버리고 TX FIFO에서 새 워드를 꺼냈다(§3.4.7.2 Note, §3.5.4.2).
- 가정: "OSR이 가득 찼다"는 출력 시프트 카운트가 `PULL_THRESH` 미만인 상태로 본다. 하드웨어는 카운트가 임계값에 닿으면 백그라운드 autopull로 OSR을 다시 채우기 때문이다. 에뮬레이터는 OUT 밖의 백그라운드 autopull을 구현하지 않아 카운트가 임계값 이상이면 `PULL`이 TX FIFO를 꺼낸다.
- 가정: 프로그램 메모리의 PULL이 멈춘 동안 INSTR을 쓰면 PC는 그대로이므로 INSTR 실행 뒤 같은 PULL이 다시 실행되어 멈춘다. 실물에서 확인하지 않았다.
