/**
 * RP2040 GDB Server
 *
 * Copyright (C) 2021, Uri Shaked
 */

import { CortexM0Core, SYSM_CONTROL, SYSM_MSP, SYSM_PRIMASK, SYSM_PSP } from '../cortex-m0-core.js';
import { ConsoleLogger, LogLevel, Logger } from '../utils/logging.js';
import { GDBConnection } from './gdb-connection.js';
import { IGDBTarget } from './gdb-target.js';
import {
  decodeHexBuf,
  encodeHexBuf,
  encodeHexByte,
  encodeHexUint32,
  gdbMessage,
} from './gdb-utils.js';

/** GDB 스레드 번호. core0이 1, core1이 2다. OpenOCD의 RP2040 설정도 코어를 이 번호로 보인다. */
const THREAD_IDS = [1, 2] as const;

/* string value: armv6m-none-unknown-eabi */
const lldbTriple = '61726d76366d2d6e6f6e652d756e6b6e6f776e2d65616269';

const registers = [
  `name:r0;bitsize:32;offset:0;encoding:int;format:hex;set:General Purpose Registers;generic:arg1;gcc:0;dwarf:0;`,
  `name:r1;bitsize:32;offset:4;encoding:int;format:hex;set:General Purpose Registers;generic:arg2;gcc:1;dwarf:1;`,
  `name:r2;bitsize:32;offset:8;encoding:int;format:hex;set:General Purpose Registers;generic:arg3;gcc:2;dwarf:2;`,
  `name:r3;bitsize:32;offset:12;encoding:int;format:hex;set:General Purpose Registers;generic:arg4;gcc:3;dwarf:3;`,
  `name:r4;bitsize:32;offset:16;encoding:int;format:hex;set:General Purpose Registers;gcc:4;dwarf:4;`,
  `name:r5;bitsize:32;offset:20;encoding:int;format:hex;set:General Purpose Registers;gcc:5;dwarf:5;`,
  `name:r6;bitsize:32;offset:24;encoding:int;format:hex;set:General Purpose Registers;gcc:6;dwarf:6;`,
  `name:r7;bitsize:32;offset:28;encoding:int;format:hex;set:General Purpose Registers;gcc:7;dwarf:7;`,
  `name:r8;bitsize:32;offset:32;encoding:int;format:hex;set:General Purpose Registers;gcc:8;dwarf:8;`,
  `name:r9;bitsize:32;offset:36;encoding:int;format:hex;set:General Purpose Registers;gcc:9;dwarf:9;`,
  `name:r10;bitsize:32;offset:40;encoding:int;format:hex;set:General Purpose Registers;gcc:10;dwarf:10;`,
  `name:r11;bitsize:32;offset:44;encoding:int;format:hex;set:General Purpose Registers;generic:fp;gcc:11;dwarf:11;`,
  `name:r12;bitsize:32;offset:48;encoding:int;format:hex;set:General Purpose Registers;gcc:12;dwarf:12;`,
  `name:sp;bitsize:32;offset:52;encoding:int;format:hex;set:General Purpose Registers;generic:sp;alt-name:r13;gcc:13;dwarf:13;`,
  `name:lr;bitsize:32;offset:56;encoding:int;format:hex;set:General Purpose Registers;generic:ra;alt-name:r14;gcc:14;dwarf:14;`,
  `name:pc;bitsize:32;offset:60;encoding:int;format:hex;set:General Purpose Registers;generic:pc;alt-name:r15;gcc:15;dwarf:15;`,
  `name:cpsr;bitsize:32;offset:64;encoding:int;format:hex;set:General Purpose Registers;generic:flags;alt-name:psr;gcc:16;dwarf:16;`,
];

const targetXML = `<?xml version="1.0"?>
<!DOCTYPE target SYSTEM "gdb-target.dtd">
<target version="1.0">
<architecture>arm</architecture>
<feature name="org.gnu.gdb.arm.m-profile">
<reg name="r0" bitsize="32" regnum="0" save-restore="yes" type="int" group="general"/>
<reg name="r1" bitsize="32" regnum="1" save-restore="yes" type="int" group="general"/>
<reg name="r2" bitsize="32" regnum="2" save-restore="yes" type="int" group="general"/>
<reg name="r3" bitsize="32" regnum="3" save-restore="yes" type="int" group="general"/>
<reg name="r4" bitsize="32" regnum="4" save-restore="yes" type="int" group="general"/>
<reg name="r5" bitsize="32" regnum="5" save-restore="yes" type="int" group="general"/>
<reg name="r6" bitsize="32" regnum="6" save-restore="yes" type="int" group="general"/>
<reg name="r7" bitsize="32" regnum="7" save-restore="yes" type="int" group="general"/>
<reg name="r8" bitsize="32" regnum="8" save-restore="yes" type="int" group="general"/>
<reg name="r9" bitsize="32" regnum="9" save-restore="yes" type="int" group="general"/>
<reg name="r10" bitsize="32" regnum="10" save-restore="yes" type="int" group="general"/>
<reg name="r11" bitsize="32" regnum="11" save-restore="yes" type="int" group="general"/>
<reg name="r12" bitsize="32" regnum="12" save-restore="yes" type="int" group="general"/>
<reg name="sp" bitsize="32" regnum="13" save-restore="yes" type="data_ptr" group="general"/>
<reg name="lr" bitsize="32" regnum="14" save-restore="yes" type="int" group="general"/>
<reg name="pc" bitsize="32" regnum="15" save-restore="yes" type="code_ptr" group="general"/>
<reg name="xPSR" bitsize="32" regnum="16" save-restore="yes" type="int" group="general"/>
</feature>
<feature name="org.gnu.gdb.arm.m-system">
<reg name="msp" bitsize="32" regnum="17" save-restore="yes" type="data_ptr" group="system"/>
<reg name="psp" bitsize="32" regnum="18" save-restore="yes" type="data_ptr" group="system"/>
<reg name="primask" bitsize="1" regnum="19" save-restore="yes" type="int8" group="system"/>
<reg name="basepri" bitsize="8" regnum="20" save-restore="yes" type="int8" group="system"/>
<reg name="faultmask" bitsize="1" regnum="21" save-restore="yes" type="int8" group="system"/>
<reg name="control" bitsize="2" regnum="22" save-restore="yes" type="int8" group="system"/>
</feature>
</target>`;

const LOG_NAME = 'GDBServer';

export class GDBServer {
  public logger: Logger = new ConsoleLogger(LogLevel.Warn, true);

  private readonly connections = new Set<GDBConnection>();
  /** 첫 연결 전의 `rp2040.onBreak`. 마지막 연결을 끊을 때 되돌린다. */
  private previousOnBreak: ((code: number) => void) | undefined;
  // vCont;s 처리 중이면 true다. 그동안 BKPT 정지는 단계 응답으로만 알린다.
  private stepping = false;
  // 단계 실행 중인 스레드와, 그동안 BKPT를 실행한 다른 스레드(없으면 0)
  private stepThread = 0;
  private stepBreakThread = 0;
  // 마지막으로 정지한 스레드. 정지 응답과 qC가 알린다.
  private stopThread = 1;
  // Hg로 고른 스레드. 0이면 정지한 스레드다. 레지스터와 메모리 접근이 이 코어를 쓴다.
  private registerThread = 0;
  // Hc로 고른 c·s 패킷 대상. 0이면 모든 스레드다(-1·0).
  private continueThread = 0;

  constructor(readonly target: IGDBTarget) {}

  processGDBMessage(cmd: string) {
    const { rp2040 } = this.target;
    const core = this.registerCore;

    switch (cmd[0]) {
      case '?':
        return gdbMessage(this.stopReply());

      case 'H': {
        // Hg는 레지스터·메모리 접근 대상을 고른다. -1(전체)과 0(아무거나)은 정지한 스레드다.
        // Hc는 c·s 패킷 대상을 고른다. -1과 0은 모든 스레드다. vCont를 쓰지 않는 GDB는 한 스레드만 실행할 때 Hc N을 보낸다.
        const threadId = this.parseThreadId(cmd.substring(2));
        if (threadId === null) {
          return gdbMessage('E01');
        }
        if (cmd[1] === 'g') {
          this.registerThread = threadId;
        } else if (cmd[1] === 'c') {
          this.continueThread = threadId;
        }
        return gdbMessage('OK');
      }

      case 'T':
        return gdbMessage(this.coreOf(parseInt(cmd.substring(1), 16)) ? 'OK' : 'E01');

      case 'q':
        // Query things
        if (cmd.startsWith('qSupported:')) {
          return gdbMessage('PacketSize=4000;vContSupported+;qXfer:features:read+');
        }
        if (cmd === 'qAttached') {
          return gdbMessage('1');
        }
        if (cmd === 'qfThreadInfo') {
          return gdbMessage('m' + THREAD_IDS.join(','));
        }
        if (cmd === 'qsThreadInfo') {
          return gdbMessage('l');
        }
        if (cmd === 'qC') {
          return gdbMessage(`QC${this.stopThread.toString(16)}`);
        }
        if (cmd.startsWith('qXfer:features:read:target.xml')) {
          return gdbMessage('l' + targetXML);
        }
        if (cmd.startsWith('qRegisterInfo')) {
          const index = parseInt(cmd.substring(13), 16);
          const register = registers[index];
          if (register) {
            return gdbMessage(register);
          } else {
            return gdbMessage(`E45`);
          }
        }
        if (cmd === 'qHostInfo') {
          return gdbMessage(`triple:${lldbTriple};endian:little;ptrsize:4;`);
        }
        if (cmd === 'qProcessInfo') {
          return gdbMessage('pid:1;endian:little;ptrsize:4;');
        }
        return gdbMessage('');

      case 'v':
        if (cmd === 'vCont?') {
          return gdbMessage('vCont;c;C;s;S');
        }
        if (cmd.startsWith('vCont;')) {
          // 예: vCont;s:2;c 는 스레드 2를 단계 실행하고 나머지는 계속한다.
          // 나머지 스레드의 계속(c)이 있는 단계 실행에서는 다른 코어도 실행 순서대로 함께 진행한다.
          // 신호를 실은 S·C 액션은 신호를 무시하고 s·c로 처리한다.
          const actions = cmd.substring(6).split(';');
          const stepAction = actions.find((action) => action[0].toLowerCase() === 's');
          if (stepAction) {
            const target = stepAction.split(':')[1];
            // 나머지 스레드의 계속: 스레드를 적지 않은 c, 또는 단계 실행 대상이 아닌 스레드를 적은 c:N.
            // LLDB는 계속할 스레드를 번호로 적는다(vCont;c:2;s:1).
            const othersContinue = actions.some((action) => {
              if (action[0].toLowerCase() !== 'c') {
                return false;
              }
              const continueTarget = action.split(':')[1];
              return (
                continueTarget === undefined ||
                parseInt(continueTarget, 16) !== parseInt(target, 16)
              );
            });
            const threadId = this.parseThreadId(target ?? '0');
            if (threadId === null) {
              return gdbMessage('E01');
            }
            // 스레드를 적은 단계 실행에 나머지 스레드의 계속(c)이 없으면 다른 코어는 멈춰 있어야 한다.
            // GDB는 중단점을 건너뛸 때 이렇게 보내고, 그 사이 다른 스레드의 정지를 받으면 내부 오류를 낸다.
            const alone = target !== undefined && !othersContinue;
            return gdbMessage(this.stepThreadOnce(threadId || this.stopThread, alone));
          }
          const continueActions = actions.filter((action) => action[0].toLowerCase() === 'c');
          if (continueActions.length) {
            // 계속 실행할 스레드만 실행하고 나머지 코어는 멈춰 둔다. GDB의 scheduler-locking on은 vCont;c:N을 보낸다.
            // 스레드를 적지 않은 c와 c:-1·c:0은 모든 스레드다.
            const halted = THREAD_IDS.map(() => true);
            for (const action of continueActions) {
              const target = action.split(':')[1];
              const threadId = this.parseThreadId(target ?? '0');
              if (threadId === null) {
                return gdbMessage('E01');
              }
              if (threadId === 0) {
                halted.fill(false);
              } else {
                halted[THREAD_IDS.indexOf(threadId as (typeof THREAD_IDS)[number])] = false;
              }
            }
            this.resume(halted);
            return;
          }
        }
        break;

      case 'c':
        // GDB 원격 프로토콜에서 c의 응답은 정지할 때 보내는 정지 응답이다. 바로 OK를 보내면 안 된다.
        // Hc로 스레드를 골랐으면 그 스레드만 실행한다. 주소를 붙이면(c addr) 그 스레드(아니면 정지한 스레드)를 그 주소에서 이어 실행한다.
        if (cmd.length > 1) {
          this.coreOf(this.continueThread || this.stopThread)!.PC = parseInt(cmd.substring(1), 16);
        }
        this.resume(
          THREAD_IDS.map((id) => this.continueThread !== 0 && id !== this.continueThread),
        );
        return;

      case 's':
        // Hc로 고른 스레드만 단계 실행한다. 고르지 않았으면 정지한 스레드를 단계 실행하고 다른 코어도 함께 진행한다.
        return gdbMessage(
          this.stepThreadOnce(this.continueThread || this.stopThread, this.continueThread !== 0),
        );

      case 'g': {
        // Read registers
        const buf = new Uint32Array(17);
        buf.set(core.registers);
        buf[16] = core.xPSR;
        return gdbMessage(encodeHexBuf(new Uint8Array(buf.buffer)));
      }

      case 'p': {
        // Read register
        const registerIndex = parseInt(cmd.substr(1), 16);
        if (registerIndex >= 0 && registerIndex <= 15) {
          return gdbMessage(encodeHexUint32(core.registers[registerIndex]));
        }
        const specialRegister = (sysm: number) =>
          gdbMessage(encodeHexUint32(core.readSpecialRegister(sysm)));
        switch (registerIndex) {
          case 0x10:
            return gdbMessage(encodeHexUint32(core.xPSR));
          case 0x11:
            return specialRegister(SYSM_MSP);
          case 0x12:
            return specialRegister(SYSM_PSP);
          case 0x13:
            return specialRegister(SYSM_PRIMASK);
          case 0x14:
            this.logger.warn(LOG_NAME, 'TODO BASEPRI');
            return gdbMessage(encodeHexUint32(0)); // TODO BASEPRI
          case 0x15:
            this.logger.warn(LOG_NAME, 'TODO faultmask');
            return gdbMessage(encodeHexUint32(0)); // TODO faultmask
          case 0x16:
            return specialRegister(SYSM_CONTROL);
        }
        break;
      }

      case 'P': {
        // Write register
        const params = cmd.substring(1).split('=');
        const registerIndex = parseInt(params[0], 16);
        const registerValue = params[1].trim();
        const registerBytes = registerIndex > 0x12 ? 1 : 4;
        const decodedValue = decodeHexBuf(registerValue);
        if (registerIndex < 0 || registerIndex > 0x16 || decodedValue.length !== registerBytes) {
          return gdbMessage('E00');
        }
        const valueBuffer = new Uint8Array(4);
        valueBuffer.set(decodedValue.slice(0, 4));
        const value = new DataView(valueBuffer.buffer).getUint32(0, true);
        switch (registerIndex) {
          case 0x10:
            core.xPSR = value;
            break;
          case 0x11:
            core.writeSpecialRegister(SYSM_MSP, value);
            break;
          case 0x12:
            core.writeSpecialRegister(SYSM_PSP, value);
            break;
          case 0x13:
            core.writeSpecialRegister(SYSM_PRIMASK, value);
            break;
          case 0x14:
            this.logger.warn(LOG_NAME, 'TODO BASEPRI');
            break; // TODO BASEPRI
          case 0x15:
            this.logger.warn(LOG_NAME, 'TODO faultmask');
            break; // TODO faultmask
          case 0x16:
            core.writeSpecialRegister(SYSM_CONTROL, value);
            break;
          case 13:
            // SP의 비트 1:0은 RES0이다. 다른 경로와 같이 SP 세터로 정렬한다.
            core.SP = value;
            break;
          default:
            core.registers[registerIndex] = value;
            break;
        }
        return gdbMessage('OK');
      }

      case 'm': {
        // Read memory
        const params = cmd.substr(1).split(',');
        const address = parseInt(params[0], 16);
        const length = parseInt(params[1], 16);
        let result = '';
        this.withCurrentCore(core, () => {
          for (let i = 0; i < length; i++) {
            result += encodeHexByte(rp2040.readUint8(address + i));
          }
        });
        return gdbMessage(result);
      }

      case 'M': {
        // Write memory
        const params = cmd.substr(1).split(/[,:]/);
        const address = parseInt(params[0], 16);
        const length = parseInt(params[1], 16);
        const data = decodeHexBuf(params[2].substr(0, length * 2));
        // 정렬된 4바이트는 32비트 쓰기 하나로 보낸다. SIO·PPB는 워드 접근만 받고(§2.4.3.4),
        // 주변장치는 바이트 쓰기를 32비트로 복제해 받기 때문이다(§2.1.4).
        let i = 0;
        this.withCurrentCore(core, () => {
          while (i < data.length) {
            const target = (address + i) >>> 0;
            if ((target & 3) === 0 && i + 4 <= data.length) {
              const value =
                (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24)) >>> 0;
              this.debug(`Write ${value.toString(16)} to ${target.toString(16)}`);
              rp2040.writeUint32(target, value);
              i += 4;
            } else {
              this.debug(`Write ${data[i].toString(16)} to ${target.toString(16)}`);
              rp2040.writeUint8(target, data[i]);
              i++;
            }
          }
        });
        return gdbMessage('OK');
      }
    }

    return gdbMessage('');
  }

  addConnection(connection: GDBConnection) {
    const { rp2040 } = this.target;
    if (!this.connections.size) {
      // 마지막 연결을 끊을 때 되돌린다
      this.previousOnBreak = rp2040.onBreak;
    }
    this.connections.add(connection);
    rp2040.onBreak = () => {
      this.target.stop();
      // BKPT를 실행한 코어의 PC만 되돌린다
      const core = rp2040.currentCore;
      core.PC -= core.breakRewind;
      const threadId = THREAD_IDS[rp2040.cores.indexOf(core)];
      if (this.stepping) {
        // 단계 실행한 스레드가 아니면 단계 응답 대신 이 스레드의 정지로 알린다
        if (threadId !== this.stepThread) {
          this.stepBreakThread = threadId;
        }
        return;
      }
      this.setStopThread(threadId);
      for (const connection of this.connections) {
        connection.onBreakpoint(threadId);
      }
    };
  }

  /** 멈춤 표시를 `halted`로 바꾸고 실행을 시작한다. 인덱스는 코어 번호다. */
  private resume(halted: boolean[]) {
    const { rp2040 } = this.target;
    rp2040.cores.forEach((core, index) => rp2040.scheduler.setDebugHalted(core, halted[index]));
    if (!this.target.executing) {
      this.target.execute();
    }
  }

  /** 모든 코어의 디버거 정지를 푼다. */
  private releaseCores() {
    const { rp2040 } = this.target;
    for (const core of rp2040.cores) {
      rp2040.scheduler.setDebugHalted(core, false);
    }
  }

  /**
   * Ctrl-C로 멈췄다. 정지 응답을 돌려준다. 정지 스레드는 마지막으로 정지한 스레드다.
   * 그 스레드를 디버거가 멈춰 두었으면(vCont;c:N) 실행 중이던 스레드로 알린다.
   * GDB는 정지 응답의 스레드로 전환하고, scheduler-locking on이면 다음 continue가 그 스레드만 실행하기 때문이다.
   */
  interruptStopReply() {
    const { scheduler } = this.target.rp2040;
    let threadId = this.stopThread;
    if (scheduler.debugHalted[THREAD_IDS.indexOf(threadId as (typeof THREAD_IDS)[number])]) {
      threadId = THREAD_IDS.find((_, index) => !scheduler.debugHalted[index]) ?? threadId;
    }
    this.setStopThread(threadId);
    return `T02thread:${this.stopThread.toString(16)};`;
  }

  /**
   * all-stop 모드의 GDB는 thread:N 정지 응답을 받으면 서버의 현재 스레드(Hg)도 N이 됐다고 보고
   * Hg를 다시 보내지 않는다(gdb remote.c record_currthread). 그래서 정지를 알릴 때마다 Hg 선택도 맞춘다.
   */
  private setStopThread(threadId: number) {
    this.stopThread = threadId;
    this.registerThread = threadId;
  }

  /** 스레드 하나를 한 명령 진행하고 정지 응답을 돌려준다. `alone`이면 다른 코어는 실행하지 않는다. */
  private stepThreadOnce(threadId: number, alone: boolean) {
    const { rp2040 } = this.target;
    const core = this.coreOf(threadId)!;
    // 앞선 vCont;c:N의 멈춤 표시를 푼다. 단계 실행에서 다른 코어를 멈출지는 `alone`이 정한다.
    this.releaseCores();
    // 단계 실행 중의 BKPT는 이 응답이 정지를 알린다. 따로 알리면 GDB가 정지 응답을 두 번 받는다.
    this.stepping = true;
    this.stepThread = threadId;
    this.stepBreakThread = 0;
    try {
      if (alone) {
        rp2040.stepAlone(core);
      } else {
        rp2040.step(core);
      }
    } finally {
      this.stepping = false;
    }
    if (this.stepBreakThread) {
      this.setStopThread(this.stepBreakThread);
      return this.stopReply();
    }
    this.setStopThread(threadId);
    const registerStatus = [];
    for (let i = 0; i < 17; i++) {
      const value = i === 16 ? core.xPSR : core.registers[i];
      registerStatus.push(`${encodeHexByte(i)}:${encodeHexUint32(value)}`);
    }
    return `T05${registerStatus.join(';')};thread:${threadId.toString(16)};reason:trace;`;
  }

  private stopReply() {
    return `T05thread:${this.stopThread.toString(16)};`;
  }

  private coreOf(threadId: number): CortexM0Core | undefined {
    const index = THREAD_IDS.indexOf(threadId as (typeof THREAD_IDS)[number]);
    return index < 0 ? undefined : this.target.rp2040.cores[index];
  }

  /** Hg로 고른 코어. 고르지 않았으면(0) 마지막으로 정지한 코어다. */
  private get registerCore() {
    return this.coreOf(this.registerThread || this.stopThread)!;
  }

  /** -1과 0은 0으로 돌려준다. 없는 스레드면 null이다. */
  private parseThreadId(text: string) {
    if (text === '-1' || text === '0') {
      return 0;
    }
    const threadId = parseInt(text, 16);
    return this.coreOf(threadId) ? threadId : null;
  }

  /** SIO·PPB가 코어별로 다르므로 메모리 접근은 고른 코어의 관점으로 한다. */
  private withCurrentCore(core: CortexM0Core, access: () => void) {
    const { rp2040 } = this.target;
    const previous = rp2040.currentCore;
    rp2040.currentCore = core;
    try {
      access();
    } finally {
      rp2040.currentCore = previous;
    }
  }

  removeConnection(connection: GDBConnection) {
    this.connections.delete(connection);
    // 디버거가 떠난 뒤에도 코어가 멈춰 있지 않게 한다
    if (!this.connections.size) {
      this.continueThread = 0;
      this.releaseCores();
      if (this.previousOnBreak) {
        this.target.rp2040.onBreak = this.previousOnBreak;
        this.previousOnBreak = undefined;
      }
    }
  }

  debug(msg: string) {
    this.logger.debug(LOG_NAME, msg);
  }

  info(msg: string) {
    this.logger.info(LOG_NAME, msg);
  }

  warn(msg: string) {
    this.logger.warn(LOG_NAME, msg);
  }

  error(msg: string) {
    this.logger.error(LOG_NAME, msg);
  }
}
