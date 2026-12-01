import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { RP2040 } from '../rp2040.js';
import { USBDevice } from '../usb/usb-device.js';

const USBCTRL_REGS = 0x50110000;
const MAIN_CTRL = USBCTRL_REGS + 0x40;
const SIE_STATUS = USBCTRL_REGS + 0x50;
const INTR = USBCTRL_REGS + 0x8c;

const MAIN_CTRL_CONTROLLER_EN = 1 << 0;
const MAIN_CTRL_HOST_NDEVICE = 1 << 1;
const SIE_STATUS_SPEED_BITS = 0x3 << 8;
const SIE_STATUS_SPEED_FS = 0x2 << 8;
const INTR_HOST_CONN_DIS = 1 << 0;

/** 모든 요청에 NAK로 응답하는 최소 장치 */
function nakDevice(): USBDevice {
  const nak = () => ({ status: 'nak' as const });
  return {
    address: 0,
    handleSetupPacket: nak,
    handleDataOut: nak,
    handleDataIn: nak,
    onReset: () => {},
  };
}

function hostWithDevice() {
  const rp2040 = new RP2040(new MockClock());
  rp2040.writeUint32(MAIN_CTRL, MAIN_CTRL_CONTROLLER_EN | MAIN_CTRL_HOST_NDEVICE);
  rp2040.usbCtrl.connectDevice(nakDevice());
  return rp2040;
}

describe('RPUSBController: 호스트 연결 인터럽트', () => {
  it('SIE_STATUS.SPEED에 쓰면 INTR.HOST_CONN_DIS가 지워진다', () => {
    const rp2040 = hostWithDevice();
    expect(rp2040.readUint32(INTR) & INTR_HOST_CONN_DIS).toBeTruthy();
    rp2040.writeUint32(SIE_STATUS, SIE_STATUS_SPEED_BITS);
    expect(rp2040.readUint32(INTR) & INTR_HOST_CONN_DIS).toBeFalsy();
  });

  it('SIE_STATUS.SPEED에 써도 연결된 장치의 속도 값은 유지된다', () => {
    // TinyUSB는 인터럽트를 지운 뒤 SPEED를 다시 읽어 장치 속도를 판단한다
    const rp2040 = hostWithDevice();
    rp2040.writeUint32(SIE_STATUS, SIE_STATUS_SPEED_BITS);
    expect(rp2040.readUint32(SIE_STATUS) & SIE_STATUS_SPEED_BITS).toEqual(SIE_STATUS_SPEED_FS);
  });
});
