import { RPUSBController } from '../peripherals/usb.js';
import { FIFO } from '../utils/fifo.js';
import { DataDirection, DescriptorType, SetupRecipient, SetupType } from './interfaces.js';
import {
  createSetupPacket,
  getDescriptorPacket,
  setDeviceAddressPacket,
  setDeviceConfigurationPacket,
} from './setup.js';

// CDC stuff
const CDC_REQUEST_SET_CONTROL_LINE_STATE = 0x22;

const CDC_DTR = 1 << 0;
const CDC_RTS = 1 << 1;

const CDC_COMM_CLASS = 2;
const CDC_DATA_CLASS = 10;
const ENDPOINT_BULK = 2;

const TX_FIFO_SIZE = 512;

const ENDPOINT_ZERO = 0;
const CONFIGURATION_DESCRIPTOR_SIZE = 9;

/**
 * 설정 디스크립터에서 첫 CDC 데이터 인터페이스의 bulk 엔드포인트 번호와,
 * 그 앞에 나온 CDC 통신 인터페이스 번호(`controlInterface`)를 찾는다. 못 찾은 값은 -1이다.
 * CDC가 여러 개면 첫 CDC를 쓴다. 호스트 OS도 첫 CDC를 첫 직렬 포트로 연다.
 */
export function extractEndpointNumbers(descriptors: ArrayLike<number>) {
  let index = 0;
  let commInterface = -1;
  let foundInterface = false;
  const result = {
    in: -1,
    out: -1,
    controlInterface: -1,
  };
  while (index < descriptors.length) {
    const len = descriptors[index];
    if (len < 2 || descriptors.length < index + len) {
      break;
    }
    const type = descriptors[index + 1];
    if (type === DescriptorType.Interface && len === 9) {
      if (foundInterface) {
        // 첫 CDC 데이터 인터페이스의 엔드포인트를 모두 읽었다
        break;
      }
      const interfaceNumber = descriptors[index + 2];
      const numEndpoints = descriptors[index + 4];
      const interfaceClass = descriptors[index + 5];
      if (interfaceClass === CDC_COMM_CLASS) {
        commInterface = interfaceNumber;
      }
      foundInterface = numEndpoints === 2 && interfaceClass === CDC_DATA_CLASS;
      if (foundInterface) {
        result.controlInterface = commInterface;
      }
    }
    if (foundInterface && type === DescriptorType.Endpoint && len === 7) {
      const address = descriptors[index + 2];
      const attributes = descriptors[index + 3];
      if ((attributes & 0x3) === ENDPOINT_BULK) {
        if (address & 0x80) {
          result.in = address & 0xf;
        } else {
          result.out = address & 0xf;
        }
      }
    }
    index += descriptors[index];
  }
  return result;
}

export class USBCDC {
  readonly txFIFO = new FIFO(TX_FIFO_SIZE);

  onSerialData?: (buffer: Uint8Array) => void;
  onDeviceConnected?: () => void;

  private initialized = false;
  private descriptorsSize: number | null = null;
  private descriptors: number[] = [];
  private outEndpoint = -1;
  private inEndpoint = -1;
  /** SET_CONTROL_LINE_STATE를 보낼 CDC 통신 인터페이스 번호. */
  private controlInterface = 0;
  /** Size of an OUT transfer the device armed while we had no data to send. */
  private pendingReadSize: number | null = null;

  constructor(readonly usb: RPUSBController) {
    this.usb.onUSBEnabled = () => {
      // 장치가 USB를 다시 켜면(칩 리셋 뒤 펌웨어 재시작 등) 처음부터 다시 열거한다.
      this.initialized = false;
      this.descriptorsSize = null;
      this.descriptors = [];
      this.outEndpoint = -1;
      this.inEndpoint = -1;
      this.controlInterface = 0;
      this.pendingReadSize = null;
      this.usb.resetDevice();
    };
    this.usb.onResetReceived = () => {
      this.usb.sendSetupPacket(setDeviceAddressPacket(1));
    };
    this.usb.onEndpointWrite = (endpoint, buffer) => {
      if (endpoint === ENDPOINT_ZERO && buffer.length === 0) {
        if (this.descriptorsSize == null) {
          this.usb.sendSetupPacket(
            getDescriptorPacket(DescriptorType.Configration, CONFIGURATION_DESCRIPTOR_SIZE),
          );
        }
        // Acknowledgement
        else if (!this.initialized) {
          this.cdcSetControlLineState(CDC_DTR | CDC_RTS, this.controlInterface);
          this.onDeviceConnected?.();
        }
      }
      if (endpoint === ENDPOINT_ZERO && buffer.length > 1) {
        if (
          buffer.length === CONFIGURATION_DESCRIPTOR_SIZE &&
          buffer[1] === DescriptorType.Configration &&
          this.descriptorsSize == null
        ) {
          this.descriptorsSize = (buffer[3] << 8) | buffer[2];
          this.usb.sendSetupPacket(
            getDescriptorPacket(DescriptorType.Configration, this.descriptorsSize),
          );
        } else if (this.descriptorsSize != null && this.descriptors.length < this.descriptorsSize) {
          this.descriptors.push(...buffer);
        }
        if (this.descriptorsSize === this.descriptors.length) {
          const endpoints = extractEndpointNumbers(this.descriptors);
          this.inEndpoint = endpoints.in;
          this.outEndpoint = endpoints.out;
          // 통신 인터페이스를 못 찾으면 예전처럼 인터페이스 0으로 보낸다
          this.controlInterface = Math.max(endpoints.controlInterface, 0);

          // Now configure the device
          this.usb.sendSetupPacket(setDeviceConfigurationPacket(1));
        }
      }
      if (endpoint === this.inEndpoint) {
        this.onSerialData?.(buffer);
      }
    };
    this.usb.onEndpointRead = (endpoint, size) => {
      if (endpoint === this.outEndpoint) {
        if (this.txFIFO.empty) {
          // A real host NAKs OUT transfers until it has data to send. Completing the
          // transfer with a zero-length packet instead makes the device re-arm the
          // endpoint immediately, which floods it with USB interrupts while idle.
          this.pendingReadSize = size;
          return;
        }
        this.completeRead(size);
      }
    };
  }

  private completeRead(size: number) {
    const buffer = new Uint8Array(Math.min(size, this.txFIFO.itemCount));
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = this.txFIFO.pull();
    }
    this.usb.endpointReadDone(this.outEndpoint, buffer);
  }

  // USB CDC PSTN 1.2 §6.3.12: 클래스·인터페이스 요청(bmRequestType 0x21)이고 wIndex는 통신 인터페이스다.
  private cdcSetControlLineState(value: number, interfaceNumber: number) {
    this.usb.sendSetupPacket(
      createSetupPacket({
        dataDirection: DataDirection.HostToDevice,
        type: SetupType.Class,
        recipient: SetupRecipient.Interface,
        bRequest: CDC_REQUEST_SET_CONTROL_LINE_STATE,
        wValue: value,
        wIndex: interfaceNumber,
        wLength: 0,
      }),
    );
    this.initialized = true;
  }

  sendSerialByte(data: number) {
    this.txFIFO.push(data);
    if (this.pendingReadSize != null) {
      const size = this.pendingReadSize;
      this.pendingReadSize = null;
      this.completeRead(size);
    }
  }
}
