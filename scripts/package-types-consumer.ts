// check-package.mjs가 tarball을 설치한 디렉터리에 .mts와 .cts로 복사해 타입 검사한다. 실행하지 않는다.
// 같은 코드로 import 조건(dist/esm)과 require 조건(dist/cjs)의 선언 파일을 모두 검사한다.

import {
  ConsoleLogger,
  FIFO,
  GDBServer,
  GPIOPin,
  GPIOPinState,
  LogLevel,
  RP2040,
  RPI2C,
  RPPIO,
  RPUSBController,
  Simulator,
  StateMachine,
  USBCDC,
  createSetupPacket,
  getDescriptorPacket,
  parseSetupPacket,
  setDeviceAddressPacket,
  setDeviceConfigurationPacket,
  DataDirection,
  DescriptorType,
  SetupRecipient,
  SetupType,
  USBDescriptorType,
  type ChipResetSource,
  type ClockListener,
  type ClockName,
  type ISetupPacketParams,
  type Logger,
  type Peripheral,
} from '@cp949/rp2040js';
import * as rp2040js from '@cp949/rp2040js';
import { GDBTCPServer } from '@cp949/rp2040js/gdb-tcp-server';

export function runSimulator() {
  const simulator = new Simulator();
  const mcu: RP2040 = simulator.rp2040;
  mcu.loadBootrom(new Uint32Array(4 * 1024));
  mcu.writeUint32(0x20000000, 0x12345678);
  const word: number = mcu.readUint32(0x20000000);
  const clkSys: number = mcu.clkSys;

  const onClock: ClockListener = (next, previous) => void [next, previous];
  const clockName: ClockName = 'peri';
  const clkPeri: number = mcu.clocks.frequency(clockName);
  const removeClockListener: () => boolean = mcu.clocks.onChange(clockName, onClock);
  removeClockListener();
  const removeSysListener: () => boolean = mcu.addClockListener(onClock);
  removeSysListener();
  mcu.updateClocks();
  mcu.clocks.update();
  // @ts-expect-error clkPeriChanged는 private이다.
  mcu.uart[0].clkPeriChanged();
  // @ts-expect-error clk_usb는 ClockName에 없다.
  mcu.clocks.frequency('usb');
  // @ts-expect-error clkSys는 읽기 전용이다.
  mcu.clkSys = clkPeri;

  const logger: Logger = new ConsoleLogger(LogLevel.Warn, true);
  mcu.logger = logger;

  const pin: GPIOPin = mcu.gpio[25];
  const removePinListener: () => boolean = pin.addListener((state, oldState) => {
    const high: boolean = state === GPIOPinState.High && oldState !== GPIOPinState.High;
    void high;
  });
  removePinListener();
  pin.setInputValue(true);

  const pio: RPPIO = mcu.pio[0];
  const machine: StateMachine = pio.machines[0];
  const i2c: RPI2C = mcu.i2c[0];
  const peripheral: Peripheral = i2c;
  void [machine, peripheral];

  const resetSource: ChipResetSource = 'run';
  mcu.vregAndChipReset.chipReset(resetSource);
  // @ts-expect-error 리셋 원인은 power-on, run, debug-port뿐이다.
  mcu.vregAndChipReset.chipReset('watchdog');

  simulator.realtime = true;
  simulator.realtimeMaxLagNanos = 50_000_000;
  simulator.wallClock = () => 0;
  const realtime: boolean = simulator.realtime;
  void realtime;
  simulator.execute();
  simulator.stop();
  const executing: boolean = simulator.executing;
  return { word, clkSys, executing };
}

export function connectUSB(simulator: Simulator) {
  const usb: RPUSBController = simulator.rp2040.usbCtrl;
  const cdc = new USBCDC(usb);
  cdc.onSerialData = (buffer: Uint8Array) => void buffer;
  cdc.onDeviceConnected = () => {};
  cdc.sendSerialByte(0x41);
  const fifo: FIFO = new FIFO(8);

  const params: ISetupPacketParams = {
    dataDirection: DataDirection.DeviceToHost,
    type: SetupType.Standard,
    recipient: SetupRecipient.Device,
    bRequest: 6,
    wValue: DescriptorType.Device << 8,
    wIndex: 0,
    wLength: 18,
  };
  const packets: Uint8Array[] = [
    createSetupPacket(params),
    getDescriptorPacket(DescriptorType.Configration, 9),
    setDeviceAddressPacket(1),
    setDeviceConfigurationPacket(1),
  ];
  const parsed = parseSetupPacket(packets[0]);
  const descriptorType: number = USBDescriptorType.Device;
  return { fifo, parsed, descriptorType };
}

export function startGDB(simulator: Simulator) {
  const server = new GDBTCPServer(simulator, 3333);
  const base: GDBServer = server;
  const port: number = server.port;
  base.processGDBMessage('?');

  // 테스트용 시계와 내부 모듈은 공개 진입점에 없다.
  // @ts-expect-error 테스트 전용
  void rp2040js.MockClock;
  // @ts-expect-error 내부 클래스
  void rp2040js.SimulationClock;
  // @ts-expect-error 내부 클래스
  void rp2040js.RPUART;
  return port;
}

// @ts-expect-error exports 맵에 없는 경로는 가져올 수 없다.
export type DeepImport = typeof import('@cp949/rp2040js/dist/esm/clock/mock-clock.js');
