import fs from 'fs';
import { GPIOPinState } from '@cp949/rp2040js';
import minimist from 'minimist';
import { loadMicropythonFlashImage } from '../load-flash.js';
import { prepareChip } from './harness/chip.js';

const args = minimist(process.argv.slice(2));

const { simulator, mcu } = prepareChip({ image: 'micropython.uf2' });

const littlefs = 'littlefs-spi.img';

if (fs.existsSync(littlefs)) {
  console.log(`Loading littlefs image ${littlefs}`);
  loadMicropythonFlashImage(littlefs, mcu);
}

let spiBuf = '';
mcu.gpio[5].addListener((state: GPIOPinState, oldState: GPIOPinState) => {
  if (!spiBuf) {
    return;
  }

  if (state === GPIOPinState.High && oldState === GPIOPinState.Low) {
    if (spiBuf !== args._?.shift()) {
      console.log('SPI TEST FAILED.');
      process.exit(1);
    } else {
      console.log('SPI MESSAGE RECEIVED.');
      spiBuf = '';
    }

    if (args._.length === 0) {
      console.log('SPI TEST PASSED.');
      process.exit(0);
    }
  }
});

const transmitAlarm = mcu.clock.createAlarm(() => {
  mcu.spi[0].completeTransmit(0);
});
mcu.spi[0].onTransmit = (char) => {
  spiBuf += String.fromCharCode(char);
  transmitAlarm.schedule(2000); // 2us per byte, so 4 MHz SPI
};

mcu.bootFromFlash();
simulator.execute();
