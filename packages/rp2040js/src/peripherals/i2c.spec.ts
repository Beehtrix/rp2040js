import { describe, expect, it, vi } from 'vitest';
import { RP2040 } from '../rp2040.js';
import { I2CMode, RPI2C } from './i2c.js';

const IC_CON = 0x00;
const IC_TAR = 0x04;
const IC_DATA_CMD = 0x10;
const IC_ENABLE = 0x6c;
const IC_RAW_INTR_STAT = 0x34;

const IC_10BITADDR_MASTER = 1 << 4;
const SPECIAL = 1 << 11;
const GC_OR_START = 1 << 10;
const ENABLE = 1 << 0;
const CMD = 1 << 8;
const R_TX_ABRT = 1 << 6;
const ABRT_GCALL_READ = 1 << 5;
const ABRT_GCALL_NOACK = 1 << 4;
const ABRT_7B_ADDR_NOACK = 1 << 0;

function enableMaster(i2c: RPI2C, control = i2c.control) {
  i2c.writeUint32(IC_ENABLE, 0);
  i2c.writeUint32(IC_CON, control);
  i2c.writeUint32(IC_ENABLE, ENABLE);
}

describe('RPI2C', () => {
  it('7비트 모드에서 onConnect에는 IC_TAR bit 6:0만 넘긴다', () => {
    const rp2040 = new RP2040();
    const i2c = rp2040.i2c[0];
    const onConnect = vi.fn(() => {
      i2c.completeConnect(true);
    });
    i2c.onStart = () => i2c.completeStart();
    i2c.onConnect = onConnect;
    i2c.onWriteByte = () => i2c.completeWrite(true);
    i2c.onStop = () => i2c.completeStop();

    enableMaster(i2c);
    // bit 7을 켜도 7비트 주소 단계에는 0x55만 나간다.
    i2c.writeUint32(IC_TAR, 0xd5);
    i2c.writeUint32(IC_DATA_CMD, 0x12);

    expect(onConnect).toHaveBeenCalledWith(0x55, I2CMode.Write);
  });

  it('10비트 모드에서는 IC_TAR bit 9:0을 onConnect에 넘긴다', () => {
    const rp2040 = new RP2040();
    const i2c = rp2040.i2c[0];
    const onConnect = vi.fn(() => {
      i2c.completeConnect(true);
    });
    i2c.onStart = () => i2c.completeStart();
    i2c.onConnect = onConnect;
    i2c.onWriteByte = () => i2c.completeWrite(true);
    i2c.onStop = () => i2c.completeStop();

    enableMaster(i2c, i2c.control | IC_10BITADDR_MASTER);
    i2c.writeUint32(IC_TAR, 0x2aa);
    i2c.writeUint32(IC_DATA_CMD, 0x12);

    expect(onConnect).toHaveBeenCalledWith(0x2aa, I2CMode.Write);
  });

  it('General Call은 주소 0x00 쓰기로 연결한다', () => {
    const rp2040 = new RP2040();
    const i2c = rp2040.i2c[0];
    const onConnect = vi.fn(() => {
      i2c.completeConnect(true);
    });
    i2c.onStart = () => i2c.completeStart();
    i2c.onConnect = onConnect;
    i2c.onWriteByte = () => i2c.completeWrite(true);
    i2c.onStop = () => i2c.completeStop();

    enableMaster(i2c);
    // SPECIAL=1, GC_OR_START=0. bit 9:0 값은 연결 주소에 쓰지 않는다.
    i2c.writeUint32(IC_TAR, SPECIAL | 0x55);
    i2c.writeUint32(IC_DATA_CMD, 0x12);

    expect(onConnect).toHaveBeenCalledWith(0x00, I2CMode.Write);
    expect(i2c.readUint32(IC_TAR)).toEqual(SPECIAL | 0x55);
  });

  it('General Call NACK는 ABRT_GCALL_NOACK를 세운다', () => {
    const rp2040 = new RP2040();
    const i2c = rp2040.i2c[0];
    i2c.onStart = () => i2c.completeStart();
    i2c.onConnect = () => i2c.completeConnect(false);
    i2c.onStop = () => i2c.completeStop();

    enableMaster(i2c);
    i2c.writeUint32(IC_TAR, SPECIAL | 0x55);
    i2c.writeUint32(IC_DATA_CMD, 0x12);

    expect(i2c.readUint32(IC_RAW_INTR_STAT) & R_TX_ABRT).toBeTruthy();
    expect(i2c.abortSource & ABRT_GCALL_NOACK).toBeTruthy();
    expect(i2c.abortSource & ABRT_7B_ADDR_NOACK).toBeFalsy();
  });

  it('General Call 읽기는 ABRT_GCALL_READ로 abort한다', () => {
    const rp2040 = new RP2040();
    const i2c = rp2040.i2c[0];
    const onConnect = vi.fn();
    i2c.onStart = () => i2c.completeStart();
    i2c.onConnect = onConnect;
    i2c.onStop = () => i2c.completeStop();

    enableMaster(i2c);
    i2c.writeUint32(IC_TAR, SPECIAL);
    i2c.writeUint32(IC_DATA_CMD, CMD);

    expect(onConnect).not.toHaveBeenCalled();
    expect(i2c.readUint32(IC_RAW_INTR_STAT) & R_TX_ABRT).toBeTruthy();
    expect(i2c.abortSource & ABRT_GCALL_READ).toBeTruthy();
  });

  it('START BYTE는 SPECIAL·GC_OR_START를 저장하고 일반 주소로 연결한다', () => {
    const rp2040 = new RP2040();
    const i2c = rp2040.i2c[0];
    const onConnect = vi.fn(() => {
      i2c.completeConnect(true);
    });
    i2c.onStart = () => i2c.completeStart();
    i2c.onConnect = onConnect;
    i2c.onWriteByte = () => i2c.completeWrite(true);
    i2c.onStop = () => i2c.completeStop();

    enableMaster(i2c);
    i2c.writeUint32(IC_TAR, SPECIAL | GC_OR_START | 0x42);
    i2c.writeUint32(IC_DATA_CMD, 0x12);

    expect(i2c.readUint32(IC_TAR)).toEqual(SPECIAL | GC_OR_START | 0x42);
    expect(onConnect).toHaveBeenCalledWith(0x42, I2CMode.Write);
  });
});
