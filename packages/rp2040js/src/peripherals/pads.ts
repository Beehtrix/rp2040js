import { RP2040 } from '../rp2040.js';
import { BasePeripheral, Peripheral } from './peripheral.js';
import { RegisterTable } from './register-table.js';

const VOLTAGE_SELECT = 0;
const GPIO_FIRST = 0x4;
const GPIO_LAST = 0x78;
// SWCLK·SWD pad는 GPIO 번호가 없어 핀 모델 없이 값만 가진다(표 347~348). 동작에 쓰이지 않는다.
const SWCLK = 0x7c;
const SWD = 0x80;
// 표 345~356: 모든 pad 레지스터의 쓸 수 있는 비트는 OD[7]~SLEWFAST[0]다.
const PAD_WRITE_BITS = 0xff;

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

  // bank0만 SWCLK·SWD를 가진다. 리셋값은 SWCLK가 OD·IE·DRIVE 4 mA·PUE·SCHMITT, SWD는 OD만 0이다.
  private readonly registers = new RegisterTable(
    this.bank === 'bank0'
      ? [
          { offset: SWCLK, reset: 0xda, writeMask: PAD_WRITE_BITS },
          { offset: SWD, reset: 0x5a, writeMask: PAD_WRITE_BITS },
        ]
      : [],
  );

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
        // GPIOPin 리셋값으로 돌리고 pad만 QSPI 값으로 덮어쓴다. pull이 켜진 핀은 리셋 직후 pull 값을 읽는다.
        pin.reset(reset);
      });
    }
  }

  /** VOLTAGE_SELECT와 pad 레지스터를 리셋값으로 돌린다(표 345·346, 표 350~356). */
  reset() {
    this.voltageSelect = 0;
    this.registers.reset();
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
    const tableValue = this.registers.read(offset);
    if (tableValue !== undefined) {
      return tableValue;
    }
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
    if (this.registers.write(offset, value)) {
      return;
    }
    if (offset >= this.firstPadRegister && offset <= this.lastPadRegister) {
      const gpio = this.getPinFromOffset(offset);
      gpio.writePad(value & PAD_WRITE_BITS);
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
