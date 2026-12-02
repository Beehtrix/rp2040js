import { FLASH_START_ADDRESS, RPBus } from './bus.js';
import { IClock } from './clock/clock.js';
import { SimulationClock } from './clock/simulation-clock.js';
import { CortexM0Core } from './cortex-m0-core.js';
import { GPIOPin } from './gpio-pin.js';
import { IRQ } from './irq.js';
import { RPADC } from './peripherals/adc.js';
import { RPBUSCTRL } from './peripherals/busctrl.js';
import { type ClockListener, RPClocks } from './peripherals/clocks.js';
import { DREQChannel, RPDMA } from './peripherals/dma.js';
import { RPI2C } from './peripherals/i2c.js';
import { RPIOQSPI } from './peripherals/io-qspi.js';
import { RPIO } from './peripherals/io.js';
import { RPPADS } from './peripherals/pads.js';
import { Peripheral } from './peripherals/peripheral.js';
import { RPPIO } from './peripherals/pio.js';
import { RPPLL } from './peripherals/pll.js';
import { RPPPB } from './peripherals/ppb.js';
import { RPPSM } from './peripherals/psm.js';
import { RPPWM } from './peripherals/pwm.js';
import { RPReset } from './peripherals/reset.js';
import { RPROSC } from './peripherals/rosc.js';
import { RP2040RTC } from './peripherals/rtc.js';
import { RPSPI } from './peripherals/spi.js';
import { RPSSI } from './peripherals/ssi.js';
import { RP2040SysCfg } from './peripherals/syscfg.js';
import { RP2040SysInfo } from './peripherals/sysinfo.js';
import { RPTBMAN } from './peripherals/tbman.js';
import { RPTimer } from './peripherals/timer.js';
import { RPUART } from './peripherals/uart.js';
import { RPUSBController } from './peripherals/usb.js';
import { RPVregAndChipReset } from './peripherals/vreg-and-chip-reset.js';
import { RPWatchdog } from './peripherals/watchdog.js';
import { RPXIPCtrl } from './peripherals/xip-ctrl.js';
import { RPXOSC } from './peripherals/xosc.js';
import { RPSIO } from './sio.js';
import { ConsoleLogger, LogLevel, Logger } from './utils/logging.js';

// 주소 상수는 bus.ts에 있다. 기존 import 경로를 유지하려고 다시 내보낸다.
export {
  APB_START_ADDRESS,
  DPRAM_START_ADDRESS,
  FLASH_END_ADDRESS,
  FLASH_START_ADDRESS,
  RAM_START_ADDRESS,
  SIO_START_ADDRESS,
  SRAM_NONSTRIPED_END_ADDRESS,
  SRAM_NONSTRIPED_START_ADDRESS,
} from './bus.js';

export type { ClockListener } from './peripherals/clocks.js';

// bootFromFlash가 쓰는 레지스터 오프셋. IO_QSPI GPIO_QSPI_SS_CTRL(표 327)과 SSI SER(표 603)이다.
const IO_QSPI_SS_CTRL = 0x0c;
const SSI_SER = 0x10;

const KB = 1024;
const MB = 1024 * KB;
const MHz = 1_000_000;

export class RP2040 {
  readonly bootrom = new Uint32Array(4 * KB);
  readonly sram = new Uint8Array(264 * KB);
  readonly sramView = new DataView(this.sram.buffer);
  // flash는 비휘발이다. 지운 상태(0xff)로 만들고 reset()은 데이터를 바꾸지 않는다.
  readonly flash = new Uint8Array(16 * MB).fill(0xff);
  readonly flash16 = new Uint16Array(this.flash.buffer);
  readonly flashView = new DataView(this.flash.buffer);
  readonly usbDPRAM = new Uint8Array(4 * KB);
  readonly usbDPRAMView = new DataView(this.usbDPRAM.buffer);

  readonly core = new CortexM0Core(this);

  // 발진기 주파수(Hz). clocks보다 먼저 초기화해야 RPClocks 생성자가 읽을 수 있다.
  private xoscHz = 12 * MHz;
  private roscHz = 6.5 * MHz;

  readonly pllSys = new RPPLL(this, 'PLL_SYS_BASE');
  readonly pllUsb = new RPPLL(this, 'PLL_USB_BASE');
  readonly clocks = new RPClocks(this, 'CLOCKS_BASE');

  /** clk_sys 주파수(Hz). `clocks.frequency('sys')`와 같다. */
  get clkSys() {
    return this.clocks.frequency('sys');
  }

  /** clk_peri 주파수(Hz). `clocks.frequency('peri')`와 같다. */
  get clkPeri() {
    return this.clocks.frequency('peri');
  }

  /** Crystal oscillator frequency. 12 MHz on the Raspberry Pi Pico and most other boards. */
  get xoscFreq() {
    return this.xoscHz;
  }

  /** 값이 바뀌면 클록을 다시 계산한다. 펌웨어가 클록 레지스터를 쓰기 전에는 값만 저장한다. */
  set xoscFreq(value: number) {
    if (value !== this.xoscHz) {
      this.xoscHz = value;
      this.clocks.oscillatorChanged();
    }
  }

  /** Ring oscillator frequency. Varies with voltage/temperature on real silicon. */
  get roscFreq() {
    return this.roscHz;
  }

  /** 값이 바뀌면 클록을 다시 계산한다. 펌웨어가 클록 레지스터를 쓰기 전에는 값만 저장한다. */
  set roscFreq(value: number) {
    if (value !== this.roscHz) {
      this.roscHz = value;
      this.clocks.oscillatorChanged();
    }
  }

  readonly ppb = new RPPPB(this, 'PPB');
  readonly sio = new RPSIO(this);

  readonly uart = [
    new RPUART(this, 'UART0', IRQ.UART0, {
      rx: DREQChannel.DREQ_UART0_RX,
      tx: DREQChannel.DREQ_UART0_TX,
    }),
    new RPUART(this, 'UART1', IRQ.UART1, {
      rx: DREQChannel.DREQ_UART1_RX,
      tx: DREQChannel.DREQ_UART1_TX,
    }),
  ];
  readonly i2c = [new RPI2C(this, 'I2C0', IRQ.I2C0), new RPI2C(this, 'I2C1', IRQ.I2C1)];
  readonly pwm = new RPPWM(this, 'PWM_BASE');
  readonly adc = new RPADC(this, 'ADC');

  readonly gpio = [
    new GPIOPin(this, 0),
    new GPIOPin(this, 1),
    new GPIOPin(this, 2),
    new GPIOPin(this, 3),
    new GPIOPin(this, 4),
    new GPIOPin(this, 5),
    new GPIOPin(this, 6),
    new GPIOPin(this, 7),
    new GPIOPin(this, 8),
    new GPIOPin(this, 9),
    new GPIOPin(this, 10),
    new GPIOPin(this, 11),
    new GPIOPin(this, 12),
    new GPIOPin(this, 13),
    new GPIOPin(this, 14),
    new GPIOPin(this, 15),
    new GPIOPin(this, 16),
    new GPIOPin(this, 17),
    new GPIOPin(this, 18),
    new GPIOPin(this, 19),
    new GPIOPin(this, 20),
    new GPIOPin(this, 21),
    new GPIOPin(this, 22),
    new GPIOPin(this, 23),
    new GPIOPin(this, 24),
    new GPIOPin(this, 25),
    new GPIOPin(this, 26),
    new GPIOPin(this, 27),
    new GPIOPin(this, 28),
    new GPIOPin(this, 29),
  ];

  readonly qspi = [
    new GPIOPin(this, 0, 'SCLK'),
    new GPIOPin(this, 1, 'SS'),
    new GPIOPin(this, 2, 'SD0'),
    new GPIOPin(this, 3, 'SD1'),
    new GPIOPin(this, 4, 'SD2'),
    new GPIOPin(this, 5, 'SD3'),
  ];

  readonly dma = new RPDMA(this, 'DMA');
  readonly pio = [
    new RPPIO(this, 'PIO0', IRQ.PIO0_IRQ0, 0),
    new RPPIO(this, 'PIO1', IRQ.PIO1_IRQ0, 1),
  ];
  readonly usbCtrl = new RPUSBController(this, 'USB');
  readonly spi = [
    new RPSPI(this, 'SPI0', IRQ.SPI0, {
      rx: DREQChannel.DREQ_SPI0_RX,
      tx: DREQChannel.DREQ_SPI0_TX,
    }),
    new RPSPI(this, 'SPI1', IRQ.SPI1, {
      rx: DREQChannel.DREQ_SPI1_RX,
      tx: DREQChannel.DREQ_SPI1_TX,
    }),
  ];

  public logger: Logger = new ConsoleLogger(LogLevel.Debug, true);

  readonly ssi = new RPSSI(this, 'SSI');
  readonly ioQspi = new RPIOQSPI(this, 'IO_QSPI_BASE');
  private readonly padsQspi = new RPPADS(this, 'PADS_QSPI_BASE', 'qspi');
  /** XIP 캐시 컨트롤러 레지스터. 버스가 `ERR_BADWRITE`로 XIP 미러 쓰기의 폴트 여부를 정한다. */
  readonly xipCtrl = new RPXIPCtrl(this, 'XIP_CTRL_BASE');
  /** 전압 레귤레이터와 칩 수준 리셋 블록. `chipReset()`으로 리셋 원인을 CHIP_RESET에 남긴다. */
  readonly vregAndChipReset = new RPVregAndChipReset(this, 'VREG_AND_CHIP_RESET_BASE');
  /** watchdog 타이머. 만료하거나 `CTRL.TRIGGER`를 쓰면 `onWatchdogTrigger`를 부른다. 기본 처리기는 `reset()`이다. */
  readonly watchdog = new RPWatchdog(this, 'WATCHDOG_BASE');

  readonly peripherals: { [index: number]: Peripheral } = {
    0x14000: this.xipCtrl,
    0x18000: this.ssi,
    0x40000: new RP2040SysInfo(this, 'SYSINFO_BASE'),
    0x40004: new RP2040SysCfg(this, 'SYSCFG'),
    0x40008: this.clocks,
    0x4000c: new RPReset(this, 'RESETS_BASE'),
    0x40010: new RPPSM(this, 'PSM_BASE'),
    0x40014: new RPIO(this, 'IO_BANK0_BASE'),
    0x40018: this.ioQspi,
    0x4001c: new RPPADS(this, 'PADS_BANK0_BASE', 'bank0'),
    0x40020: this.padsQspi,
    0x40024: new RPXOSC(this, 'XOSC_BASE'),
    0x40028: this.pllSys,
    0x4002c: this.pllUsb,
    0x40030: new RPBUSCTRL(this, 'BUSCTRL_BASE'),
    0x40034: this.uart[0],
    0x40038: this.uart[1],
    0x4003c: this.spi[0],
    0x40040: this.spi[1],
    0x40044: this.i2c[0],
    0x40048: this.i2c[1],
    0x4004c: this.adc,
    0x40050: this.pwm,
    0x40054: new RPTimer(this, 'TIMER_BASE'),
    0x40058: this.watchdog,
    0x4005c: new RP2040RTC(this, 'RTC_BASE'),
    0x40060: new RPROSC(this, 'ROSC_BASE'),
    0x40064: this.vregAndChipReset,
    0x4006c: new RPTBMAN(this, 'TBMAN_BASE'),
    0x50000: this.dma,
    0x50110: this.usbCtrl,
    0x50200: this.pio[0],
    0x50300: this.pio[1],
  };

  // 메모리 배열 필드보다 뒤에 만들어야 RPBus가 배열을 받는다
  private readonly bus = new RPBus(this);

  /**
   * 폴트 접근 수. 버스는 미매핑 주소 접근, 32비트 비정렬 접근, XIP 미러 쓰기마다 1씩 올린다.
   * 코어의 LDRH·LDRSH·STRH는 홀수 주소에서 1 올린다.
   * 버스는 접근한 쪽(코어, DMA, GDB)을 가리지 않고 센다. 코어는 명령 하나 전후의 값을 비교해
   * 자기 접근의 폴트만 HardFault로 처리한다.
   */
  busFaults = 0;

  // BKPT 명령이 부른다. UDF와 정의되지 않은 명령은 HardFault로 진입하며 이 훅을 부르지 않는다.
  // oxlint-disable-next-line eslint/no-unused-vars
  public onBreak = (code: number) => {};

  constructor(readonly clock: IClock = new SimulationClock()) {
    this.reset();
  }

  loadBootrom(bootromData: Uint32Array) {
    this.bootrom.set(bootromData);
    this.reset();
  }

  /**
   * bootrom을 건너뛰고 flash 시작 주소(`0x10000000`)의 부트 2단계부터 실행하도록 준비한다.
   * bootrom이 부트 2단계로 넘어가기 전에 하는 QSPI 설정 중 flash 명령에 필요한 두 가지를 대신 한다.
   * - IO_QSPI `GPIO_QSPI_SS_CTRL`의 FUNCSEL을 0(`xip_ss_n`)으로 써서 SS를 SSI에 연결한다.
   * - SSI `SER`에 1을 써서 슬레이브 0을 선택한다.
   *
   * 리셋 상태(FUNCSEL 0x1f, `SER` 0)에서는 SS가 high로 남아 flash가 SSI 명령을 받지 못한다.
   * 근거는 `docs/design/03-ssi-flash.md`의 "bootrom을 건너뛰는 경우"에 있다.
   */
  bootFromFlash() {
    this.ioQspi.writeUint32(IO_QSPI_SS_CTRL, 0);
    this.ssi.writeUint32(SSI_SER, 1);
    this.core.PC = FLASH_START_ADDRESS;
  }

  reset() {
    this.core.reset();
    this.pwm.reset();
    for (const uart of this.uart) {
      uart.reset();
    }
    // QSPI·XIP 경로는 bootrom과 부트 2단계가 리셋 상태를 전제로 설정한다.
    // flash 칩은 휘발성 상태(WEL, 받던 명령)만 지우고 데이터는 둔다.
    this.xipCtrl.reset();
    this.ssi.reset();
    this.ioQspi.reset();
    this.padsQspi.reset();
    // 리셋한 SSI·IO_QSPI·pad로 CS 레벨을 다시 계산해 flash에 알린다
    this.ssi.updateChipSelect();
  }

  readUint32(address: number) {
    return this.bus.readUint32(address);
  }

  /** @deprecated `clocks.update()`를 쓴다. */
  updateClocks() {
    this.clocks.update();
  }

  /** @deprecated `clocks.onChange('sys', listener)`를 쓴다. 해제 함수를 돌려준다. */
  addClockListener(listener: ClockListener) {
    return this.clocks.onChange('sys', listener);
  }

  findPeripheral(address: number) {
    return this.bus.findPeripheral(address);
  }

  readUint16(address: number) {
    return this.bus.readUint16(address);
  }

  readUint8(address: number) {
    return this.bus.readUint8(address);
  }

  writeUint32(address: number, value: number) {
    this.bus.writeUint32(address, value);
  }

  writeUint8(address: number, value: number) {
    this.bus.writeUint8(address, value);
  }

  writeUint16(address: number, value: number) {
    this.bus.writeUint16(address, value);
  }

  get gpioValues() {
    const { gpio } = this;
    let result = 0;
    for (let gpioIndex = 0; gpioIndex < gpio.length; gpioIndex++) {
      if (gpio[gpioIndex].inputValue) {
        result |= 1 << gpioIndex;
      }
    }
    return result;
  }

  setInterrupt(irq: number, value: boolean) {
    this.core.setInterrupt(irq, value);
  }

  updateIOInterrupt() {
    let interruptValue = false;
    for (const pin of this.gpio) {
      if (pin.irqValue) {
        interruptValue = true;
      }
    }
    this.setInterrupt(IRQ.IO_BANK0, interruptValue);
  }

  step() {
    // dormant 중에는 클록이 멈춰 있다. 명령을 실행하지 않는다.
    if (this.core.dormant) {
      return;
    }
    this.core.executeInstruction();
  }
}
