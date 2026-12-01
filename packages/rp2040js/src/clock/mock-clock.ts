import { SimulationClock } from './simulation-clock.js';

export class MockClock extends SimulationClock {
  advance(deltaMicros: number) {
    this.tick(deltaMicros * 1000);
  }
}
