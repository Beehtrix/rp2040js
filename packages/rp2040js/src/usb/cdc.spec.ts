import { describe, expect, it, vi } from 'vitest';
import { RPUSBController } from '../peripherals/usb.js';
import { extractEndpointNumbers, USBCDC } from './cdc.js';

// 디스크립터 바이트를 디스크립터 단위로 한 줄씩 묶으려고 배열 spread를 쓴다.
/* oxlint-disable unicorn/no-useless-spread */

describe('extractEndpointNumbers', () => {
  it('should not die if the descriptors are invalid', () => {
    expect(extractEndpointNumbers([0])).toEqual({
      in: -1,
      out: -1,
    });

    expect(extractEndpointNumbers([9])).toEqual({
      in: -1,
      out: -1,
    });
  });

  it('should extract the endpoint numbers from Pi Pico SDK descriptors', () => {
    const sdkCDCDescriptors = [
      ...[9, 2, 84, 0, 3, 1, 0, 128, 125],
      ...[8, 11, 0, 2, 2, 2, 0, 0],
      ...[9, 4, 0, 0, 1, 2, 2, 0, 4],
      ...[5, 36, 0, 32, 1],
      ...[5, 36, 1, 0, 1],
      ...[4, 36, 2, 2],
      ...[5, 36, 6, 0, 1],
      ...[7, 5, 129, 3, 8, 0, 16],
      ...[9, 4, 1, 0, 2, 10, 0, 0, 0],
      ...[7, 5, 2, 2, 64, 0, 0],
      ...[7, 5, 130, 2, 64, 0, 0],
      ...[9, 4, 2, 0, 0, 255, 0, 1, 5],
    ];
    expect(extractEndpointNumbers(sdkCDCDescriptors)).toEqual({
      in: 2,
      out: 2,
    });
  });

  it('should extract the endpoint numbers from MicroPython descriptors', () => {
    const micropythonDescriptors = [
      ...[9, 2, 75, 0, 2, 1, 0, 128, 125], // Configuration descriptor
      ...[8, 11, 0, 2, 2, 2, 0, 0],
      ...[9, 4, 0, 0, 1, 2, 2, 0, 4], // Interface descriptor
      ...[5, 36, 0, 32, 1],
      ...[5, 36, 1, 0, 1],
      ...[4, 36, 2, 2],
      ...[5, 36, 6, 0, 1],
      ...[7, 5, 129, 3, 8, 0, 16], // Endpoint (interrupt)
      ...[9, 4, 1, 0, 2, 10, 0, 0, 0], // interface (CDC-Data class)
      ...[7, 5, 2, 2, 64, 0, 0], // Endpoint (bulk)
      ...[7, 5, 130, 2, 64, 0, 0], // Endpoint (bulk)
    ];
    expect(extractEndpointNumbers(micropythonDescriptors)).toEqual({
      in: 2,
      out: 2,
    });
  });

  it('should extract the endpoint numbers from CircuitPython descriptors', () => {
    const circuitPythonDescriptors = [
      ...[9, 2, 218, 0, 6, 1, 0, 128, 50],
      ...[8, 11, 0, 2, 2, 2, 0, 0],
      ...[9, 4, 0, 0, 1, 2, 2, 0, 4],
      ...[5, 36, 0, 16, 1],
      ...[5, 36, 1, 1, 1],
      ...[4, 36, 2, 2],
      ...[5, 36, 6, 0, 1],
      ...[7, 5, 129, 3, 64, 0, 16],
      ...[9, 4, 1, 0, 2, 10, 0, 0, 5],
      ...[7, 5, 2, 2, 64, 0, 0],
      ...[7, 5, 130, 2, 64, 0, 0],
      ...[9, 4, 2, 0, 2, 8, 6, 80, 6],
      ...[7, 5, 131, 2, 64, 0, 0],
      ...[7, 5, 3, 2, 64, 0, 0],
      ...[9, 4, 3, 0, 2, 3, 0, 0, 7],
      ...[9, 33, 17, 1, 0, 1, 34, 195, 0],
      ...[7, 5, 132, 3, 64, 0, 8],
      ...[7, 5, 4, 3, 64, 0, 8],
      ...[9, 4, 4, 0, 0, 1, 1, 0, 11],
      ...[9, 36, 1, 0, 1, 9, 0, 1, 5],
      ...[9, 4, 5, 0, 2, 1, 3, 0, 10],
      ...[7, 36, 1, 0, 1, 37, 0],
      ...[6, 36, 2, 1, 1, 8],
      ...[6, 36, 2, 2, 2, 0],
      ...[9, 36, 3, 1, 3, 1, 2, 1, 9],
      ...[9, 36, 3, 2, 4, 1, 1, 1, 0],
      ...[7, 5, 5, 2, 64, 0, 0],
      ...[5, 37, 1, 1, 1],
      ...[7, 5, 133, 2, 64, 0, 0],
      ...[5, 37, 1, 1, 3],
    ];
    expect(extractEndpointNumbers(circuitPythonDescriptors)).toEqual({
      in: 2,
      out: 2,
    });
  });

  it('should extract the endpoint numbers from Arduino Core descriptors', () => {
    const arduinoCoreDescriptors = [
      ...[9, 2, 75, 0, 2, 1, 0, 192, 250],
      ...[8, 11, 0, 2, 2, 2, 0, 0],
      ...[9, 4, 0, 0, 1, 2, 2, 1, 0], //     Interface
      ...[5, 36, 0, 16, 1],
      ...[5, 36, 1, 3, 1],
      ...[4, 36, 2, 6],
      ...[5, 36, 6, 0, 1],
      ...[7, 5, 130, 3, 64, 0, 16], // Endpoint
      ...[9, 4, 1, 0, 2, 10, 0, 0, 0], //  Interface
      ...[7, 5, 129, 2, 64, 0, 0], // Endpoint
      ...[7, 5, 1, 2, 64, 0, 0], // Endpoint
    ];
    expect(extractEndpointNumbers(arduinoCoreDescriptors)).toEqual({
      in: 1,
      out: 1,
    });
  });
});

const micropythonDescriptors = [
  ...[9, 2, 75, 0, 2, 1, 0, 128, 125], // Configuration descriptor
  ...[8, 11, 0, 2, 2, 2, 0, 0],
  ...[9, 4, 0, 0, 1, 2, 2, 0, 4], // Interface descriptor
  ...[5, 36, 0, 32, 1],
  ...[5, 36, 1, 0, 1],
  ...[4, 36, 2, 2],
  ...[5, 36, 6, 0, 1],
  ...[7, 5, 129, 3, 8, 0, 16], // Endpoint (interrupt)
  ...[9, 4, 1, 0, 2, 10, 0, 0, 0], // interface (CDC-Data class)
  ...[7, 5, 2, 2, 64, 0, 0], // Endpoint (bulk OUT 2)
  ...[7, 5, 130, 2, 64, 0, 0], // Endpoint (bulk IN 2)
];

/** A USBCDC on a fake controller, enumerated with MicroPython's descriptors (OUT endpoint 2). */
function createEnumeratedCDC() {
  const reads: { endpoint: number; data: number[] }[] = [];
  const usb = {
    resetDevice() {},
    sendSetupPacket() {},
    endpointReadDone(endpoint: number, buffer: Uint8Array) {
      reads.push({ endpoint, data: Array.from(buffer) });
    },
  } as Partial<RPUSBController> as RPUSBController;
  const cdc = new USBCDC(usb);
  usb.onEndpointWrite!(0, new Uint8Array(0)); // ack -> host asks for the configuration
  usb.onEndpointWrite!(0, new Uint8Array(micropythonDescriptors.slice(0, 9)));
  usb.onEndpointWrite!(0, new Uint8Array(micropythonDescriptors));
  return { cdc, usb, reads };
}

describe('USBCDC host', () => {
  it('should not answer an OUT transfer with an empty packet when it has no data', () => {
    const { usb, reads } = createEnumeratedCDC();
    usb.onEndpointRead!(2, 64);
    // A real host NAKs until it has data; an empty packet would make the device
    // re-arm at once and flood it with interrupts.
    expect(reads).toEqual([]);
  });

  it('should complete a pending OUT transfer as soon as data is sent', () => {
    const { cdc, usb, reads } = createEnumeratedCDC();
    usb.onEndpointRead!(2, 64);
    cdc.sendSerialByte(0x41);
    expect(reads).toEqual([{ endpoint: 2, data: [0x41] }]);

    // Bytes sent while no transfer is armed wait for the next one.
    cdc.sendSerialByte(0x42);
    cdc.sendSerialByte(0x43);
    expect(reads).toHaveLength(1);
    usb.onEndpointRead!(2, 64);
    expect(reads[1]).toEqual({ endpoint: 2, data: [0x42, 0x43] });
  });

  it('should complete an OUT transfer at once when data is already queued', () => {
    const { cdc, usb, reads } = createEnumeratedCDC();
    cdc.sendSerialByte(0x31);
    cdc.sendSerialByte(0x32);
    cdc.sendSerialByte(0x33);
    usb.onEndpointRead!(2, 2);
    expect(reads).toEqual([{ endpoint: 2, data: [0x31, 0x32] }]);
    usb.onEndpointRead!(2, 64);
    expect(reads[1]).toEqual({ endpoint: 2, data: [0x33] });
  });

  it('should ignore reads on other endpoints', () => {
    const { cdc, usb, reads } = createEnumeratedCDC();
    usb.onEndpointRead!(1, 64);
    cdc.sendSerialByte(0x41);
    expect(reads).toEqual([]);
  });
});

// 장치가 USB를 다시 켜면(칩 리셋 뒤 펌웨어 재시작) 호스트 모델이 처음부터 다시 열거해야 한다.
describe('USBCDC 재열거', () => {
  it('장치가 USB를 다시 켜면 설정 디스크립터를 다시 요청하고 연결 콜백을 다시 부른다', () => {
    const setups: number[][] = [];
    const { cdc, usb } = createEnumeratedCDC();
    usb.sendSetupPacket = (packet: Uint8Array) => {
      setups.push(Array.from(packet));
    };
    const connected = vi.fn();
    cdc.onDeviceConnected = connected;
    usb.onEndpointWrite!(0, new Uint8Array(0)); // 첫 열거의 SET_CONFIGURATION 응답
    expect(connected).toHaveBeenCalledTimes(1);

    usb.onUSBEnabled!();
    setups.length = 0;
    usb.onEndpointWrite!(0, new Uint8Array(0)); // SET_ADDRESS 응답
    // 설정 디스크립터 9바이트를 다시 요청한다(GET_DESCRIPTOR, wLength 9)
    expect(setups[0].slice(0, 2)).toEqual([0x80, 6]);
    expect(setups[0][6]).toBe(9);
    usb.onEndpointWrite!(0, new Uint8Array(micropythonDescriptors.slice(0, 9)));
    usb.onEndpointWrite!(0, new Uint8Array(micropythonDescriptors));
    // 전체 디스크립터를 다시 받은 뒤에만 SET_CONFIGURATION을 한 번 보낸다(bRequest 9)
    expect(setups.map((setup) => setup[1])).toEqual([6, 6, 9]);
    usb.onEndpointWrite!(0, new Uint8Array(0)); // SET_CONFIGURATION 응답
    expect(connected).toHaveBeenCalledTimes(2);
  });

  it('USB를 다시 켜면 이전 열거의 OUT 대기와 IN 엔드포인트를 다시 열거할 때까지 쓰지 않는다', () => {
    const { cdc, usb, reads } = createEnumeratedCDC();
    const serial = vi.fn();
    cdc.onSerialData = serial;
    usb.onEndpointRead!(2, 64); // 보낼 데이터가 없어 대기한다
    usb.onUSBEnabled!();
    cdc.sendSerialByte(0x41);
    usb.onEndpointWrite!(2, new Uint8Array([0x42]));
    expect(reads).toEqual([]);
    expect(serial).not.toHaveBeenCalled();
  });
});
