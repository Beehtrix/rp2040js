// 펌웨어와 시리얼 줄을 주고받는 어댑터. 실행기(repl.ts)는 이 interface만 안다.
import { RP2040, USBCDC } from '@cp949/rp2040js';

export interface SerialListeners {
  /** 장치가 보낸 바이트를 받는다. 받은 순서대로 부른다. */
  onData(bytes: Uint8Array): void;
  /** 호스트가 장치를 열면 부른다. 연결 개념이 없는 어댑터는 부르지 않는다. */
  onConnected?(): void;
}

export interface SerialLink {
  /** 문자를 한 글자씩 보내고 마지막에 '\r'를 보낸다. */
  sendLine(text: string): void;

  /** 아직 보내지 못한 바이트가 있는지 여부. 나눠 보내지 않는 어댑터는 정의하지 않는다. */
  readonly busy?: boolean;

  /** 수신 핸들러를 건다. 한 번만 부르는 것을 전제한다. 두 번째 호출은 핸들러를 덮어쓴다. */
  listen(listeners: SerialListeners): void;
}

/** 칩의 USB CDC에 호스트로 붙는 어댑터. 부팅 전에 만들어야 한다. */
export function createUsbCdcLink(mcu: RP2040): SerialLink {
  const cdc = new USBCDC(mcu.usbCtrl);
  return {
    sendLine(text) {
      for (const char of text) {
        cdc.sendSerialByte(char.charCodeAt(0));
      }
      cdc.sendSerialByte('\r'.charCodeAt(0));
    },
    listen({ onData, onConnected }) {
      if (onConnected) {
        cdc.onDeviceConnected = onConnected;
      }
      cdc.onSerialData = onData;
    },
  };
}

/**
 * 칩의 UART에 호스트로 붙는 어댑터. 부팅 전에 만들어야 한다.
 * `uart.feedByte`는 전송 속도를 흉내 내지 않는다. 한꺼번에 넣으면 32바이트 RX FIFO가 넘친다.
 * 그래서 한 바이트를 보내고, 장치가 바이트를 되돌려 보낼 때마다 다음 바이트를 보낸다.
 */
export function createUartLink(mcu: RP2040, index = 0): SerialLink {
  const uart = mcu.uart[index];
  let pending: number[] = [];
  // `onData` 안에서 새 줄을 보냈다. 첫 바이트가 이미 나갔으므로 다음 바이트는 에코를 기다린다.
  let startedLine = false;

  function sendNextByte() {
    const byte = pending.shift();
    if (byte !== undefined) {
      uart.feedByte(byte);
    }
  }

  return {
    sendLine(text) {
      pending = [...text, '\r'].map((char) => char.charCodeAt(0));
      startedLine = true;
      sendNextByte();
    },
    get busy() {
      return pending.length > 0;
    },
    listen({ onData }) {
      uart.onByte = (byte) => {
        startedLine = false;
        onData(Uint8Array.of(byte));
        // 장치가 줄바꿈을 낼 때는 보내지 않는다. 줄바꿈은 에코가 아니라서 FIFO 여유를 줄인다.
        if (!startedLine && byte !== 0x0a) {
          sendNextByte();
        }
      };
    },
  };
}
