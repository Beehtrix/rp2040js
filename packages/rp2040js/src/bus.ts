/**
 * 칩 모델의 메모리 맵 decode와 접근 폭 변환을 맡는 버스.
 * 주소의 상위 바이트로 256칸 표에서 주소 창을 고르고, 창 안의 세부 decode는 창마다 한다.
 * 고정 창이 맡지 않는 주소는 `RP2040.peripherals` 맵에서 접근할 때마다 찾는다.
 * 맵 키가 고정 창과 겹칠 때의 조회 순서는 설계 문서의 "주소 창" 절에 있다.
 * 주소 창 표와 폭 정책은 `docs/design/02-bus.md`에 있다.
 */
import type { RP2040 } from './rp2040.js';

export const FLASH_START_ADDRESS = 0x10000000;
export const FLASH_END_ADDRESS = 0x14000000;
export const RAM_START_ADDRESS = 0x20000000;
/** SRAM 뱅크 0~3을 64KB씩 스트라이프 없이 보는 미러의 시작 주소 */
export const SRAM_NONSTRIPED_START_ADDRESS = 0x21000000;
export const SRAM_NONSTRIPED_END_ADDRESS = 0x21040000;
export const APB_START_ADDRESS = 0x40000000;
export const DPRAM_START_ADDRESS = 0x50100000;
export const SIO_START_ADDRESS = 0xd0000000;
/** XIP 캐시 SRAM 세그먼트(0x15000000~0x15ffffff)의 상위 바이트. 16KB SRAM이 세그먼트 전체에 미러된다. */
const XIP_SRAM_SEGMENT = 0x15;

const LOG_NAME = 'RP2040';

// 주소 창 종류. WINDOWS의 값이다. 0은 고정 창이 없는 상위 바이트다.
/** 0x00: 부트 ROM. 그 뒤 주소는 peripherals 맵에서 찾는다. */
const WINDOW_BOOTROM = 1;
/** 0x10: 캐시를 거치는 XIP flash */
const WINDOW_XIP = 2;
/** 0x11~0x13: XIP_NOALLOC, XIP_NOCACHE, XIP_NOCACHE_NOALLOC 미러 */
const WINDOW_XIP_MIRROR = 3;
/** 0x20: 스트라이프 SRAM */
const WINDOW_SRAM = 4;
/** 0x21: SRAM 비스트라이프 미러 */
const WINDOW_SRAM_NONSTRIPED = 5;
/** 0x50: USB DPRAM. 그 밖의 주소는 peripherals 맵에서 찾는다. */
const WINDOW_DPRAM = 6;
/** 0xd0~0xdf: SIO */
const WINDOW_SIO = 7;
/** 0xe0: PPB. 0xe000e000~0xe000efff만 맡는다. */
const WINDOW_PPB = 8;

/** 주소의 상위 바이트로 고르는 주소 창 종류 표 */
const WINDOWS = new Uint8Array(256);
WINDOWS[0x00] = WINDOW_BOOTROM;
WINDOWS[0x10] = WINDOW_XIP;
WINDOWS[0x11] = WINDOW_XIP_MIRROR;
WINDOWS[0x12] = WINDOW_XIP_MIRROR;
WINDOWS[0x13] = WINDOW_XIP_MIRROR;
WINDOWS[0x20] = WINDOW_SRAM;
WINDOWS[0x21] = WINDOW_SRAM_NONSTRIPED;
WINDOWS[0x50] = WINDOW_DPRAM;
WINDOWS.fill(WINDOW_SIO, 0xd0, 0xe0);
WINDOWS[0xe0] = WINDOW_PPB;

/**
 * 하드웨어에는 있지만 이 칩 모델이 구현하지 않은 슬레이브 창인지 본다.
 * XIP_AUX(0x50400000)가 16KB 창이다.
 * 슬레이브가 있으므로 미매핑 버스 에러로 세지 않는다(§2.2.2.9).
 * 접근은 경고만 남기고 읽기는 0xffffffff, 쓰기는 무시한다.
 */
function isUnmodeledSlave(address: number) {
  return address >>> 14 === 0x14100;
}

/**
 * 워드 접근만 받는 범위(0xd0000000~0xefffffff)인지 본다.
 * 데이터시트 §2.4.3.4: "The processor supports only word size accesses in the range
 * 0xd0000000 - 0xefffffff." §2.4.4.1·§2.4.5.1은 시스템 제어·NVIC 레지스터의
 * 하프워드·바이트 접근을 Unpredictable로 둔다.
 */
function isWordOnly(address: number) {
  const top = address >>> 28;
  return top === 0xd || top === 0xe;
}

/**
 * 비스트라이프 미러 주소를 sram 배열 오프셋으로 바꾼다.
 * sram 배열은 0x20000000 기준 스트라이프 순서이고, 뱅크 b의 워드 w는
 * 시스템 워드 w*4+b에 해당한다(데이터시트 표 154).
 */
function nonStripedSramOffset(address: number) {
  const offset = address - SRAM_NONSTRIPED_START_ADDRESS;
  const bank = offset >>> 16;
  const wordInBank = (offset & 0xffff) >>> 2;
  return (((wordInBank << 2) | bank) << 2) | (offset & 0x3);
}

/**
 * 칩 모델의 버스. `RP2040`의 메모리 접근 메서드 6개가 이 클래스에 위임한다.
 * 주소는 부호 있는 32비트 정수로 와도 같은 부호 없는 주소로 다룬다.
 */
export class RPBus {
  private readonly bootrom: Uint32Array;
  private readonly sram: Uint8Array;
  private readonly sramView: DataView;
  private readonly flash: Uint8Array;
  private readonly flashView: DataView;
  private readonly usbDPRAM: Uint8Array;
  private readonly usbDPRAMView: DataView;
  private readonly bootromEnd: number;
  private readonly sramEnd: number;
  private readonly xipEnd: number;
  private readonly dpramEnd: number;

  constructor(private readonly rp2040: RP2040) {
    this.bootrom = rp2040.bootrom;
    this.sram = rp2040.sram;
    this.sramView = rp2040.sramView;
    this.flash = rp2040.flash;
    this.flashView = rp2040.flashView;
    this.usbDPRAM = rp2040.usbDPRAM;
    this.usbDPRAMView = rp2040.usbDPRAMView;
    this.bootromEnd = this.bootrom.length * 4;
    this.sramEnd = RAM_START_ADDRESS + this.sram.length;
    this.xipEnd = FLASH_START_ADDRESS + this.flash.length;
    this.dpramEnd = DPRAM_START_ADDRESS + this.usbDPRAM.length;
  }

  /**
   * 주소가 속한 16KB 주소 창의 주변장치. 맵은 호출할 때마다 조회한다.
   * 반환 타입은 `RP2040.findPeripheral`의 기존 공개 타입(`Peripheral`)을 유지한다.
   */
  findPeripheral(address: number) {
    return this.rp2040.peripherals[(address >>> 14) << 2];
  }

  readUint32(address: number): number {
    address = address >>> 0;
    if (address & 0x3) {
      this.rp2040.logger.error(
        LOG_NAME,
        `read from address ${address.toString(16)}, which is not 32 bit aligned`,
      );
      // 하드웨어는 HardFault를 낸다(데이터시트 §2.4.8 표 110 CCR.UNALIGN_TRP).
      // 코어 명령의 비정렬 접근은 CortexM0Core가 먼저 막아 여기 오지 않는다. 여기 오는 DMA·GDB·테스트 접근은
      // 폴트를 세고 내림 정렬한 워드를 읽는다.
      this.rp2040.busFaults++;
      address = (address & 0xfffffffc) >>> 0;
    }

    switch (WINDOWS[address >>> 24]) {
      case WINDOW_SRAM:
        if (address + 3 < this.sramEnd) {
          return this.sramView.getUint32(address - RAM_START_ADDRESS, true);
        }
        break;
      case WINDOW_XIP:
      case WINDOW_XIP_MIRROR: {
        // 네 미러가 같은 flash 배열을 읽는다
        const offset = address & 0x00ff_ffff;
        if (offset + 3 < this.flash.length) {
          return this.flashView.getUint32(offset, true);
        }
        break;
      }
      case WINDOW_BOOTROM:
        if (address < this.bootromEnd) {
          return this.bootrom[address / 4];
        }
        break;
      case WINDOW_SRAM_NONSTRIPED:
        if (address < SRAM_NONSTRIPED_END_ADDRESS) {
          return this.sramView.getUint32(nonStripedSramOffset(address), true);
        }
        break;
      case WINDOW_DPRAM:
        if (address >= DPRAM_START_ADDRESS && address + 3 < this.dpramEnd) {
          return this.usbDPRAMView.getUint32(address - DPRAM_START_ADDRESS, true);
        }
        break;
      case WINDOW_SIO:
        return this.rp2040.sio.readUint32(address - SIO_START_ADDRESS);
      case WINDOW_PPB:
        if (address >>> 12 === 0xe000e) {
          return this.rp2040.ppbFor(this.rp2040.currentCore).readUint32(address & 0xfff);
        }
        break;
    }

    const peripheral = this.findPeripheral(address);
    if (peripheral) {
      return peripheral.readUint32(address & 0x3fff);
    }
    if (address >>> 24 === XIP_SRAM_SEGMENT) {
      // 접근할 수 없는 상태(EN=1 또는 POWER_DOWN=1)면 undefined라서 아래 미매핑 경로가 폴트로 센다
      const value = this.rp2040.xipCtrl.readSramWord(address);
      if (value !== undefined) {
        return value;
      }
    }
    this.rp2040.logger.warn(LOG_NAME, `Read from invalid memory address: ${address.toString(16)}`);
    // 데이터시트 §2.2: 매핑되지 않은 주소 범위는 버스 에러다
    if (!isUnmodeledSlave(address)) {
      this.rp2040.busFaults++;
    }
    return 0xffffffff;
  }

  /** flash 0x10 창과 SRAM은 그 주소부터 2바이트를 읽는다. 다른 창은 워드에서 하프워드를 고른다. */
  readUint16(address: number): number {
    if (address >= FLASH_START_ADDRESS && address + 1 < this.xipEnd) {
      return this.flashView.getUint16(address - FLASH_START_ADDRESS, true);
    } else if (address >= RAM_START_ADDRESS && address + 1 < this.sramEnd) {
      return this.sramView.getUint16(address - RAM_START_ADDRESS, true);
    }

    const value = this.readUint32(address & 0xfffffffc);
    return address & 0x2 ? (value & 0xffff0000) >>> 16 : value & 0xffff;
  }

  /** flash 0x10 창과 SRAM은 바이트 배열을 읽는다. 다른 창은 하프워드에서 바이트를 고른다. */
  readUint8(address: number): number {
    if (address >= FLASH_START_ADDRESS && address < this.xipEnd) {
      return this.flash[address - FLASH_START_ADDRESS];
    } else if (address >= RAM_START_ADDRESS && address < this.sramEnd) {
      return this.sram[address - RAM_START_ADDRESS];
    }

    const value = this.readUint16(address & 0xfffffffe);
    return (address & 0x1 ? (value & 0xff00) >>> 8 : value & 0xff) >>> 0;
  }

  writeUint32(address: number, value: number) {
    address = address >>> 0;
    if (address & 0x3) {
      this.rp2040.logger.error(
        LOG_NAME,
        `write to address ${address.toString(16)}, which is not 32 bit aligned`,
      );
      // 읽기와 같이 폴트를 세고 내림 정렬한 워드에 쓴다(§2.4.8 표 110). 코어 명령은 여기 오지 않는다.
      this.rp2040.busFaults++;
      address = (address & 0xfffffffc) >>> 0;
    }
    const peripheral = this.findPeripheral(address);
    if (peripheral) {
      const atomicType = (address & 0x3000) >> 12;
      peripheral.writeUint32Atomic(address & 0xfff, value, atomicType);
      return;
    }
    switch (WINDOWS[address >>> 24]) {
      case WINDOW_SRAM:
        if (address + 3 < this.sramEnd) {
          this.sramView.setUint32(address - RAM_START_ADDRESS, value, true);
          return;
        }
        break;
      case WINDOW_XIP:
        // 데이터시트는 0x10 창 쓰기를 캐시 항목 삭제로만 설명한다(§2.6.3.2, §2.6.3.6 표 156).
        // flash를 바꾸지 않는 것은 이 설명에서 끌어낸 해석이다. 경고와 버스 폴트 없이 버린다.
        // 폭과 CTRL.EN 상태에 관계없이 같다(가정). 창은 flash 크기와 같은 16MB다.
        // pico-sdk xip_cache_invalidate_range()가 이 창에 0을 쓴다.
        return;
      case WINDOW_XIP_MIRROR:
        // 미러 쓰기는 flash에 반영되지 않는다. XIP CTRL.ERR_BADWRITE가 1(리셋 값)이면
        // 버스 폴트를 내고 0이면 조용히 무시한다(데이터시트 §2.6.3.6 표 156).
        if (!this.rp2040.xipCtrl.errBadWrite) {
          return;
        }
        this.rp2040.logger.warn(
          LOG_NAME,
          `Write to undefined address: ${address.toString(16)} (XIP 미러 쓰기는 버스 폴트(§2.6.3.6))`,
        );
        this.rp2040.busFaults++;
        return;
      case WINDOW_BOOTROM:
        if (address < this.bootromEnd) {
          // ROM 쓰기는 효과가 없고 버스 폴트도 없다(데이터시트 §2.6.1).
          // ROM 내용은 loadBootrom()으로만 바꾼다.
          return;
        }
        break;
      case WINDOW_SRAM_NONSTRIPED:
        if (address < SRAM_NONSTRIPED_END_ADDRESS) {
          this.sramView.setUint32(nonStripedSramOffset(address), value, true);
          return;
        }
        break;
      case WINDOW_DPRAM:
        if (address >= DPRAM_START_ADDRESS && address + 3 < this.dpramEnd) {
          const offset = address - DPRAM_START_ADDRESS;
          this.usbDPRAMView.setUint32(offset, value, true);
          this.rp2040.usbCtrl.DPRAMUpdated(offset, value);
          return;
        }
        break;
      case WINDOW_SIO:
        this.rp2040.sio.writeUint32(address - SIO_START_ADDRESS, value);
        return;
      case WINDOW_PPB:
        if (address >>> 12 === 0xe000e) {
          this.rp2040.ppbFor(this.rp2040.currentCore).writeUint32(address & 0xfff, value);
          return;
        }
        break;
    }

    if (address >>> 24 === XIP_SRAM_SEGMENT && this.rp2040.xipCtrl.writeSramWord(address, value)) {
      return;
    }
    this.rp2040.logger.warn(LOG_NAME, `Write to undefined address: ${address.toString(16)}`);
    if (!isUnmodeledSlave(address)) {
      this.rp2040.busFaults++;
    }
  }

  /**
   * SRAM은 그 주소부터 2바이트를 쓴다.
   * 그 다음 peripherals 맵의 주변장치에는 하프워드를 32비트로 복제해 쓴다(데이터시트 §2.1.4).
   * 0xd0000000~0xefffffff(SIO·PPB)는 경고 후 무시한다.
   * 다른 창은 워드를 읽고 바꿔 다시 쓴다. 워드 경계에 걸치면 바이트 둘로 나눠 쓴다.
   */
  writeUint16(address: number, value: number) {
    if (address >= RAM_START_ADDRESS && address + 1 < this.sramEnd) {
      this.sramView.setUint16(address - RAM_START_ADDRESS, value, true);
      return;
    }

    const alignedAddress = (address & 0xfffffffc) >>> 0;
    const offset = address & 0x3;
    const peripheral = this.findPeripheral(address);
    if (peripheral) {
      const atomicType = (alignedAddress & 0x3000) >> 12;
      peripheral.writeUint32Atomic(
        alignedAddress & 0xfff,
        (value & 0xffff) | ((value & 0xffff) << 16),
        atomicType,
      );
      return;
    }
    if (isWordOnly(address)) {
      this.warnNarrowWrite(16, address);
      return;
    }
    if (offset === 3) {
      this.writeUint8(address, value & 0xff);
      this.writeUint8(address + 1, (value >> 8) & 0xff);
      return;
    }
    const originalValue = this.readUint32(alignedAddress);
    const newValue = new Uint32Array([originalValue]);
    new DataView(newValue.buffer).setUint16(offset, value, true);
    this.writeUint32(alignedAddress, newValue[0]);
  }

  /**
   * SRAM은 바이트 배열에 쓴다.
   * 그 다음 peripherals 맵의 주변장치에는 바이트를 32비트로 복제해 쓴다(데이터시트 §2.1.4).
   * 0xd0000000~0xefffffff(SIO·PPB)는 경고 후 무시한다.
   * 다른 창은 워드를 읽고 바꿔 다시 쓴다.
   */
  writeUint8(address: number, value: number) {
    if (address >= RAM_START_ADDRESS && address < this.sramEnd) {
      this.sram[address - RAM_START_ADDRESS] = value;
      return;
    }

    const alignedAddress = (address & 0xfffffffc) >>> 0;
    const offset = address & 0x3;
    const peripheral = this.findPeripheral(address);
    if (peripheral) {
      const atomicType = (alignedAddress & 0x3000) >> 12;
      const byte = value & 0xff;
      peripheral.writeUint32Atomic(
        alignedAddress & 0xfff,
        byte | (byte << 8) | (byte << 16) | (byte << 24),
        atomicType,
      );
      return;
    }
    if (isWordOnly(address)) {
      this.warnNarrowWrite(8, address);
      return;
    }
    const originalValue = this.readUint32(alignedAddress);
    const newValue = new Uint32Array([originalValue]);
    new DataView(newValue.buffer).setUint8(offset, value);
    this.writeUint32(alignedAddress, newValue[0]);
  }

  /** SIO·PPB 범위의 8·16비트 쓰기를 무시하며 남기는 경고 */
  private warnNarrowWrite(width: 8 | 16, address: number) {
    this.rp2040.logger.warn(
      LOG_NAME,
      `Ignored ${width}-bit write to ${(address >>> 0).toString(16)}: only 32-bit accesses are supported in d0000000-efffffff`,
    );
  }
}
