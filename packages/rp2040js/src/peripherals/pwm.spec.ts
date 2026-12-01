import { describe, expect, it } from 'vitest';
import { MockClock } from '../clock/mock-clock.js';
import { GPIOPinState } from '../gpio-pin.js';
import { RP2040 } from '../rp2040.js';

const PWM_BASE = 0x40050000;
const CH0_CSR = PWM_BASE + 0x00;
const CH0_DIV = PWM_BASE + 0x04;
const CH0_CTR = PWM_BASE + 0x08;
const CH0_CC = PWM_BASE + 0x0c;
const CH0_TOP = PWM_BASE + 0x10;
const CH1_CSR = PWM_BASE + 0x14;
const CH1_TOP = PWM_BASE + 0x24;
const PWM_INTR = PWM_BASE + 0xa4;

const ATOMIC_XOR = 0x1000;
const ATOMIC_SET = 0x2000;
const ATOMIC_CLEAR = 0x3000;

/* CH0_CSR bits */
const CSR_PH_ADV = 1 << 7;
const CSR_PH_RET = 1 << 6;
const CSR_EN = 1 << 0;
const CSR_PH_CORRECT = 1 << 1;
const CSR_A_INV = 1 << 2;
const CSR_B_INV = 1 << 3;

describe('RPPWM', () => {
  describe('PH_ADV / PH_RET', () => {
    it('should advance the counter by 1 when setting the PH_ADV bit', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 10);
      // pwm_advance_count() sets the bit through the atomic set alias
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_ADV);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(11);
    });

    it('should retard the counter by 1 when setting the PH_RET bit', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 10);
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_RET);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(9);
    });

    it('should self-clear the PH_ADV and PH_RET bits', () => {
      // pwm_advance_count() polls the bit until it reads back as zero
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN | CSR_PH_ADV | CSR_PH_RET);
      expect(rp2040.readUint32(CH0_CSR) & (CSR_PH_ADV | CSR_PH_RET)).toEqual(0);
    });

    it('should wrap around to TOP when retarding the counter past zero', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 0);
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_RET);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(0xffff);
    });

    it('should not change the counter when the channel is not running', () => {
      // Both bits are documented as acting on a running counter
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CTR, 10);
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_ADV);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(10);
    });

    it('should apply the advance when EN and PH_ADV are set in the same write', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 10);
      rp2040.writeUint32(CH0_CSR, 0);
      rp2040.writeUint32(CH0_CSR, CSR_EN | CSR_PH_ADV);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(11);
    });

    it('should not advance the counter on the write that clears EN', () => {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 10);
      rp2040.writeUint32(CH0_CSR, CSR_PH_ADV);
      expect(rp2040.readUint32(CH0_CTR)).toEqual(10);
    });

    it('should bring the wrap interrupt forward by one cycle when advancing', () => {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      rp2040.writeUint32(CH0_TOP, 999);
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH0_CTR, 0);
      rp2040.writeUint32(CH0_CSR | ATOMIC_SET, CSR_PH_ADV);
      // 1000 cycles at 125MHz is 8000ns, so the advance should pull the wrap in to 7992ns
      clock.tick(7991);
      expect(rp2040.readUint32(PWM_INTR) & 1).toEqual(0);
      clock.tick(1);
      expect(rp2040.readUint32(PWM_INTR) & 1).toEqual(1);
    });
  });

  describe('출력 파형', () => {
    // 채널 0의 A·B 출력은 GPIO0·GPIO1이다(데이터시트 Table 525). 시스템 클럭은 125MHz라 1사이클이 8ns다.
    const GPIO0_CTRL = 0x40014000 + 4;
    const GPIO1_CTRL = 0x40014000 + 1 * 8 + 4;
    const FUNCSEL_PWM = 4;
    const NANOS_PER_CYCLE = 8;
    const TOP = 1000;
    const CC_A = 100;
    const CC_B = 250;

    interface Edge {
      cycle: number;
      high: boolean;
    }

    /** TOP=1000, DIV=1로 채널 0을 켜고 A·B 핀의 변화 시각(사이클)을 기록한다. CC 기본값은 A=100·B=250이다. */
    function setupChannel0(csr: number, ccA = CC_A, ccB = CC_B) {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      rp2040.writeUint32(GPIO0_CTRL, FUNCSEL_PWM);
      rp2040.writeUint32(GPIO1_CTRL, FUNCSEL_PWM);
      rp2040.writeUint32(CH0_TOP, TOP);
      rp2040.writeUint32(CH0_CC, (ccB << 16) | ccA);
      const start = clock.nanos;
      const edgesA: Edge[] = [];
      const edgesB: Edge[] = [];
      const record = (edges: Edge[]) => (state: GPIOPinState) => {
        edges.push({
          cycle: (clock.nanos - start) / NANOS_PER_CYCLE,
          high: state === GPIOPinState.High,
        });
      };
      rp2040.gpio[0].addListener(record(edgesA));
      rp2040.gpio[1].addListener(record(edgesB));
      rp2040.writeUint32(CH0_CSR, csr | CSR_EN);
      const run = (cycles: number) => clock.tick(cycles * NANOS_PER_CYCLE);
      return { rp2040, edgesA, edgesB, run };
    }

    /** 변화 목록에서 지정한 사이클의 출력 레벨을 구한다. 첫 변화 전에는 low다. */
    function levelAt(edges: Edge[], cycle: number) {
      let level = false;
      for (const edge of edges) {
        if (edge.cycle > cycle) break;
        level = edge.high;
      }
      return level;
    }

    function highCycles(edges: Edge[], from: number, to: number) {
      let count = 0;
      for (let cycle = from; cycle < to; cycle++) {
        if (levelAt(edges, cycle)) count++;
      }
      return count;
    }

    function toTuples(edges: Edge[]) {
      return edges.map(({ cycle, high }) => [cycle, high]);
    }

    describe('phase-correct', () => {
      it('주기가 (TOP+1)×2 = 2002 사이클이다', () => {
        // 데이터시트 §4.5.2.6: period = (TOP + 1) × (PH_CORRECT + 1) × DIV
        const { rp2040, run } = setupChannel0(CSR_PH_CORRECT);
        // 카운터는 TOP까지 올라간 뒤 TOP에서 한 사이클 더 머물고 0까지 내려오며, 2002사이클째에 다시 0에서 올라간다.
        const checkpoints = [1000, 1001, 1002, 2001, 2002, 2003, 4004];
        let elapsed = 0;
        const counters = checkpoints.map((cycle) => {
          run(cycle - elapsed);
          elapsed = cycle;
          return rp2040.readUint32(CH0_CTR);
        });
        expect(counters).toEqual([1000, 1000, 999, 0, 0, 1, 0]);
      });

      it('올라갈 때와 내려갈 때 모두 카운터 < CC이면 A·B가 high다', () => {
        // 데이터시트 §4.5.2.1, 그림 107: 출력은 일반 모드와 같은 비교를 쓴다.
        const { edgesA, edgesB, run } = setupChannel0(CSR_PH_CORRECT);
        run(8008);
        // 카운터 0에서 high, 올라가며 CC에서 low, 내려오며 CC 아래(2002-CC 사이클째)에서 high
        expect(toTuples(edgesA)).toEqual([
          [0, true],
          [100, false],
          [1902, true],
          [2102, false],
          [3904, true],
          [4104, false],
          [5906, true],
          [6106, false],
          [7908, true],
        ]);
        expect(toTuples(edgesB)).toEqual([
          [0, true],
          [250, false],
          [1752, true],
          [2252, false],
          [3754, true],
          [4254, false],
          [5756, true],
          [6256, false],
          [7758, true],
        ]);
      });

      it('한 주기 동안 high 사이클 수가 2×CC다', () => {
        const { edgesA, edgesB, run } = setupChannel0(CSR_PH_CORRECT);
        run(4004);
        expect(highCycles(edgesA, 2002, 4004)).toEqual(2 * CC_A);
        expect(highCycles(edgesB, 2002, 4004)).toEqual(2 * CC_B);
      });

      it('A_INV·B_INV는 출력 레벨을 뒤집는다', () => {
        const { edgesA, edgesB, run } = setupChannel0(CSR_PH_CORRECT | CSR_A_INV | CSR_B_INV);
        run(4004);
        expect(highCycles(edgesA, 2002, 4004)).toEqual(2002 - 2 * CC_A);
        expect(highCycles(edgesB, 2002, 4004)).toEqual(2002 - 2 * CC_B);
        expect(levelAt(edgesA, 0)).toBe(false);
        expect(levelAt(edgesA, 100)).toBe(true);
      });

      it('wrap 인터럽트는 카운터가 0으로 돌아올 때만 난다(8008 사이클 동안 4회)', () => {
        // 데이터시트 §4.5.2.7: phase-correct에서는 카운터가 0으로 돌아올 때 인터럽트 요청이 난다.
        const { rp2040, run } = setupChannel0(CSR_PH_CORRECT);
        let count = 0;
        const clearAndCount = () => {
          if (rp2040.readUint32(PWM_INTR) & 1) {
            count++;
            rp2040.writeUint32(PWM_INTR, 1);
          }
        };
        for (let cycle = 0; cycle < 8008; cycle++) {
          run(1);
          clearAndCount();
          // TOP에서 방향이 바뀌는 1001·1002사이클째(2002 주기 안)에는 인터럽트가 없어야 한다.
          if (cycle % 2002 === 1001 || cycle % 2002 === 1002) {
            expect(rp2040.readUint32(PWM_INTR) & 1).toBe(0);
          }
        }
        expect(count).toBe(4);
      });

      it('wrap 인터럽트와 CC 갱신은 카운터가 0에서 0으로 넘어갈 때(2002사이클째) 일어난다', () => {
        // 데이터시트 §4.5.2.3: phase-correct에서 CC·TOP 사본은 0→0 전환 시점에 갱신된다.
        const { rp2040, edgesA, run } = setupChannel0(CSR_PH_CORRECT);
        run(10);
        rp2040.writeUint32(CH0_CC, (CC_B << 16) | 300);
        run(2001 - 10);
        expect(rp2040.readUint32(CH0_CTR)).toBe(0);
        expect(rp2040.readUint32(PWM_INTR) & 1).toBe(0);
        run(1);
        expect(rp2040.readUint32(PWM_INTR) & 1).toBe(1);
        run(2002);
        // 첫 주기는 이전 CC(100)로 내려오고, 2002사이클째부터 새 CC(300)를 쓴다.
        expect(toTuples(edgesA)).toEqual([
          [0, true],
          [100, false],
          [1902, true],
          [2302, false],
          [3704, true],
        ]);
      });

      it.each([
        { name: 'CC=0이면 항상 low다', cc: 0, high: 0 },
        { name: 'CC=TOP이면 카운터가 TOP인 두 사이클만 low다', cc: TOP, high: 2000 },
        { name: 'CC=TOP+1이면 항상 high다', cc: TOP + 1, high: 2002 },
        { name: 'CC>TOP+1이어도 항상 high다', cc: 0xffff, high: 2002 },
      ])('$name', ({ cc, high }) => {
        // 데이터시트 §4.5.2.2: 0%와 100% 출력은 토글 없이 유지된다.
        const { edgesA, run } = setupChannel0(CSR_PH_CORRECT, cc);
        run(4004);
        expect(highCycles(edgesA, 2002, 4004)).toBe(high);
        if (high === 0 || high === 2002) {
          expect(edgesA.length).toBeLessThanOrEqual(1);
        }
      });

      it('내려가는 중 EN을 껐다 켜도 카운터는 계속 내려간다', () => {
        const { rp2040, run } = setupChannel0(CSR_PH_CORRECT);
        run(1500);
        expect(rp2040.readUint32(CH0_CTR)).toBe(501);
        rp2040.writeUint32(CH0_CSR, CSR_PH_CORRECT);
        rp2040.writeUint32(CH0_CSR, CSR_PH_CORRECT | CSR_EN);
        run(1);
        expect(rp2040.readUint32(CH0_CTR)).toBe(500);
      });

      it('내려가는 중 DIV를 바꿔도 카운터는 계속 내려간다', () => {
        const { rp2040, run } = setupChannel0(CSR_PH_CORRECT);
        run(1500);
        rp2040.writeUint32(CH0_DIV, 2 << 4);
        run(2);
        expect(rp2040.readUint32(CH0_CTR)).toBe(500);
      });

      it('내려가는 중 CTR을 쓰면 쓴 값에서 계속 내려간다', () => {
        // 데이터시트는 CTR 쓰기가 방향을 바꾼다고 쓰지 않는다. 방향은 카운터 값과 별개 상태로 본다.
        const { rp2040, run } = setupChannel0(CSR_PH_CORRECT);
        run(1500);
        rp2040.writeUint32(CH0_CTR, 300);
        run(1);
        expect(rp2040.readUint32(CH0_CTR)).toBe(299);
      });

      it('내려가는 중 PH_ADV는 카운터를 한 칸 더 내린다', () => {
        // 데이터시트 §4.5.2.8: PH_ADV는 카운트 enable 펄스를 하나 끼워 넣는다.
        const { rp2040, run } = setupChannel0(CSR_PH_CORRECT);
        run(1500);
        rp2040.writeUint32(CH0_CSR, CSR_PH_CORRECT | CSR_EN | CSR_PH_ADV);
        expect(rp2040.readUint32(CH0_CTR)).toBe(500);
      });
    });

    it('실행 중 A_INV를 바꾸면 출력이 바로 뒤집힌다', () => {
      const { rp2040, edgesA, run } = setupChannel0(0);
      run(50);
      rp2040.writeUint32(CH0_CSR, CSR_EN | CSR_A_INV);
      expect(levelAt(edgesA, 50)).toBe(false);
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      expect(levelAt(edgesA, 50)).toBe(true);
    });

    describe('일반 모드', () => {
      it('enable 직후 CC > 0이면 카운터 0에서 출력이 high다', () => {
        // 데이터시트 §4.5.2.1: 카운터 < CC이면 high이므로 카운터 0에서 high다.
        const { edgesA, edgesB, run } = setupChannel0(0);
        // 2002사이클째의 두 번째 wrap 직전까지 본다.
        run(2001);
        expect(toTuples(edgesA)).toEqual([
          [0, true],
          [100, false],
          [1001, true],
          [1101, false],
        ]);
        expect(toTuples(edgesB)).toEqual([
          [0, true],
          [250, false],
          [1001, true],
          [1251, false],
        ]);
      });
    });
  });

  describe('B 핀 입력', () => {
    const CH0_CSR_ADDR = PWM_BASE + 0x00;
    const CH1_DIV = PWM_BASE + 0x18;
    const CH1_CTR = PWM_BASE + 0x1c;
    const CSR_DIVMODE_RISING = 2 << 4;
    // IO_BANK0 GPIO3_CTRL. GPIO3은 채널 1의 B 핀이다.
    const GPIO3_CTRL = 0x40014000 + 3 * 8 + 4;
    const FUNCSEL_PWM = 4;

    function setupRisingEdgeOnChannel1() {
      const rp2040 = new RP2040(new MockClock());
      rp2040.writeUint32(GPIO3_CTRL, FUNCSEL_PWM);
      rp2040.writeUint32(CH1_DIV, 1 << 4);
      rp2040.writeUint32(CH1_CSR, CSR_DIVMODE_RISING | CSR_EN);
      return rp2040;
    }

    it('상승 에지 모드에서 B 핀이 올라가면 카운터가 1 증가한다', () => {
      const rp2040 = setupRisingEdgeOnChannel1();
      rp2040.gpio[3].setInputValue(true);
      expect(rp2040.readUint32(CH1_CTR)).toEqual(1);
    });

    it('다른 채널의 B 핀이 출력이어도 입력 채널의 B 핀 에지를 센다', () => {
      const rp2040 = setupRisingEdgeOnChannel1();
      // 채널 0을 free-running으로 켜면 GPIO1·GPIO17이 출력 방향이 된다.
      rp2040.writeUint32(CH0_CSR_ADDR, CSR_EN);
      rp2040.gpio[3].setInputValue(true);
      expect(rp2040.readUint32(CH1_CTR)).toEqual(1);
    });
  });

  describe('INTR 쓰기', () => {
    // 채널 0·1이 모두 랩해 INTR 비트 0·1이 켜진 상태를 만든다. TOP 99는 100주기, 125MHz에서 800ns다.
    function setupTwoPendingChannels() {
      const clock = new MockClock();
      const rp2040 = new RP2040(clock);
      rp2040.writeUint32(CH0_TOP, 99);
      rp2040.writeUint32(CH1_TOP, 99);
      rp2040.writeUint32(CH0_CSR, CSR_EN);
      rp2040.writeUint32(CH1_CSR, CSR_EN);
      clock.tick(800);
      expect(rp2040.readUint32(PWM_INTR)).toEqual(0b11);
      return rp2040;
    }

    it.each([
      { alias: 'SET', bits: ATOMIC_SET },
      { alias: 'XOR', bits: ATOMIC_XOR },
      { alias: 'CLR', bits: ATOMIC_CLEAR },
    ])('원자적 $alias 쓰기는 값의 1인 비트의 인터럽트만 지운다', ({ bits }) => {
      const rp2040 = setupTwoPendingChannels();
      rp2040.writeUint32(PWM_INTR | bits, 0b01);
      expect(rp2040.readUint32(PWM_INTR)).toEqual(0b10);
    });

    it('일반 쓰기는 값의 1인 비트의 인터럽트만 지운다', () => {
      const rp2040 = setupTwoPendingChannels();
      rp2040.writeUint32(PWM_INTR, 0b01);
      expect(rp2040.readUint32(PWM_INTR)).toEqual(0b10);
    });
  });
});
