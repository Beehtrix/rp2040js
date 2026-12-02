import { RP2040 } from '../rp2040.js';
import { BasePeripheral, Peripheral } from './peripheral.js';

const VOLTAGE_SELECT = 0;
const GPIO_FIRST = 0x4;
const GPIO_LAST = 0x78;

const QSPI_FIRST = 0x4;
const QSPI_LAST = 0x18;

// 데이터시트 §2.19.6.4 표 351~356: PADS_QSPI 레지스터 순서는 SCLK, SD0~3, SS다.
// rp2040.qspi 배열은 SIO GPIO_HI_IN 비트 순서(SCLK, SS, SD0~3)를 따르므로 인덱스를 바꿔 찾는다.
const QSPI_PAD_TO_PIN = [0, 2, 3, 4, 5, 1];

// 레지스터 순서와 같은 QSPI pad 리셋값. SCLK 0x56(PDE=1), SD0~3 0x52(풀 없음), SS 0x5a(PUE=1).
const QSPI_PAD_RESET = [0x56, 0x52, 0x52, 0x52, 0x52, 0x5a];

// GPIO0~29 pad 리셋값(표 346): IE=1, DRIVE=4 mA, PDE=1, SCHMITT=1
export const GPIO_PAD_RESET = 0x56;

export type IIOBank = 'qspi' | 'bank0';

export class RPPADS extends BasePeripheral implements Peripheral {
  voltageSelect = 0;

  private readonly firstPadRegister = this.bank === 'qspi' ? QSPI_FIRST : GPIO_FIRST;
  private readonly lastPadRegister = this.bank === 'qspi' ? QSPI_LAST : GPIO_LAST;

  constructor(
    rp2040: RP2040,
    name: string,
    readonly bank: IIOBank,
  ) {
    super(rp2040, name);
    if (bank === 'qspi') {
      // GPIOPin 기본 padValue는 GPIO 리셋값(0x56)이라 QSPI pad만 여기서 덮어쓴다.
      QSPI_PAD_RESET.forEach((reset, padIndex) => {
        const pin = rp2040.qspi[QSPI_PAD_TO_PIN[padIndex]];
        pin.padValue = reset;
        // pull이 켜진 핀은 리셋 직후 pull 값을 읽는다.
        pin.settlePad();
      });
    }
  }

  /** VOLTAGE_SELECT와 pad 레지스터를 리셋값으로 돌린다(표 345·346, 표 350~356). */
  reset() {
    this.voltageSelect = 0;
    // GPIO pad는 IO_BANK0과 함께 RPIO.reset()이 돌린다. pad만 바꾸면 리셋 도중 에지 인터럽트가 생긴다.
    if (this.bank === 'bank0') {
      return;
    }
    for (let offset = this.firstPadRegister; offset <= this.lastPadRegister; offset += 4) {
      const padIndex = (offset - this.firstPadRegister) >>> 2;
      this.writeUint32(offset, QSPI_PAD_RESET[padIndex]);
    }
  }

  /**
   * GPIO pad 레지스터에 리셋값을 쓴다. IO_BANK0 없이 PADS_BANK0만 리셋할 때 쓴다.
   * 쓰기와 같은 경로라 입력 레벨이 바뀌면 IO_BANK0가 에지 인터럽트를 잡는다.
   */
  resetGpioPads() {
    if (this.bank !== 'bank0') {
      return;
    }
    for (let offset = this.firstPadRegister; offset <= this.lastPadRegister; offset += 4) {
      this.writeUint32(offset, GPIO_PAD_RESET);
    }
  }

  getPinFromOffset(offset: number) {
    const padIndex = (offset - this.firstPadRegister) >>> 2;
    if (this.bank === 'qspi') {
      return this.rp2040.qspi[QSPI_PAD_TO_PIN[padIndex]];
    } else {
      return this.rp2040.gpio[padIndex];
    }
  }

  readUint32(offset: number) {
    if (offset >= this.firstPadRegister && offset <= this.lastPadRegister) {
      const gpio = this.getPinFromOffset(offset);
      return gpio.padValue;
    }
    switch (offset) {
      case VOLTAGE_SELECT:
        return this.voltageSelect;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    if (offset >= this.firstPadRegister && offset <= this.lastPadRegister) {
      const gpio = this.getPinFromOffset(offset);
      const oldPadValue = gpio.padValue;
      gpio.padValue = value;
      gpio.checkForUpdates();
      // IE·PUE·PDE·OD가 바뀌면 입력 값이 바뀔 수 있다.
      if (oldPadValue !== gpio.padValue) {
        gpio.refreshInput();
      }
      return;
    }
    switch (offset) {
      case VOLTAGE_SELECT:
        this.voltageSelect = value & 1;
        break;
      default:
        super.writeUint32(offset, value);
    }
  }
}
