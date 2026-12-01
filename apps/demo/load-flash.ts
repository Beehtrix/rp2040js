import { closeSync, openSync, readSync } from 'fs';
import { RP2040 } from '@cp949/rp2040js';
import { decodeBlock } from 'uf2';

// 공개 진입점에 없는 값이라 데모에 둔다. RP2040 데이터시트 2.2절 주소 맵에서 XIP 플래시는 0x10000000에서 시작한다.
const FLASH_START_ADDRESS = 0x10000000;

const MICROPYTHON_FS_FLASH_START = 0xa0000;
const MICROPYTHON_FS_BLOCKSIZE = 4096;
const MICROPYTHON_FS_BLOCKCOUNT = 352;

const CIRCUITPYTHON_FS_FLASH_START = 0x100000;
const CIRCUITPYTHON_FS_BLOCKSIZE = 4096;
const CIRCUITPYTHON_FS_BLOCKCOUNT = 512;

function loadFlashImage(filename: string, rp2040: RP2040, flashStart: number, blockSize: number) {
  const file = openSync(filename, 'r');
  const buffer = new Uint8Array(blockSize);
  let flashAddress = flashStart;
  while (readSync(file, buffer) === buffer.length) {
    rp2040.flash.set(buffer, flashAddress);
    flashAddress += buffer.length;
  }
  closeSync(file);
}

export function loadMicropythonFlashImage(filename: string, rp2040: RP2040) {
  loadFlashImage(filename, rp2040, MICROPYTHON_FS_FLASH_START, MICROPYTHON_FS_BLOCKSIZE);
}

export function loadCircuitpythonFlashImage(filename: string, rp2040: RP2040) {
  loadFlashImage(filename, rp2040, CIRCUITPYTHON_FS_FLASH_START, CIRCUITPYTHON_FS_BLOCKSIZE);
}

export function loadUF2(filename: string, rp2040: RP2040) {
  const file = openSync(filename, 'r');
  const buffer = new Uint8Array(512);
  while (readSync(file, buffer) === buffer.length) {
    const block = decodeBlock(buffer);
    const { flashAddress, payload } = block;
    rp2040.flash.set(payload, flashAddress - FLASH_START_ADDRESS);
  }
  closeSync(file);
}

// IO_QSPI의 GPIO_QSPI_SS_CTRL. 데이터시트 표 327 기준 오프셋 0x0c다.
const IO_QSPI_SS_CTRL = 0x4001800c;
const FUNCSEL_XIP_SS_N = 0;
// SSI의 SER. 부트 2단계는 SER를 쓰지 않고 bootrom이 켜 둔 값(슬레이브 0 선택)을 그대로 쓴다.
const SSI_SER = 0x18000010;

/**
 * bootrom을 건너뛰고 flash의 부트 2단계(0x10000000)부터 실행한다.
 * bootrom은 부트 2단계로 넘어가기 전에 QSPI 핀을 SSI에 연결하고(connect_internal_flash) SER를 켠다.
 * 이 설정이 없으면 SS가 구동되지 않아 flash가 SSI 명령을 받지 못하므로 같은 설정을 여기서 한다.
 */
export function bootFromFlash(rp2040: RP2040) {
  rp2040.writeUint32(IO_QSPI_SS_CTRL, FUNCSEL_XIP_SS_N);
  rp2040.writeUint32(SSI_SER, 1);
  rp2040.core.PC = FLASH_START_ADDRESS;
}
