// Nvic: 코어 없이 pending·enable·우선순위·라인 래치를 Nvic의 공개 메서드만으로 확인한다.
// 근거: ARMv6-M NVIC 의미와 Cortex-M0+ Generic User Guide 4.2.9.1(pending은 래치이고, 처리 중이 아니고 라인이
// 아직 high인 레벨 IRQ는 ICPR로 상태가 바뀌지 않으며, 처리기에서 돌아올 때 라인을 다시 확인한다),
// 데이터시트 표 106(ICSR), §2.3.2(NMI 마스크).
// 코어를 거치는 동작(진입·반환 순서)은 nvic.spec.ts와 exception-select.spec.ts가 RP2040 버스로 확인한다.
import { describe, expect, it } from 'vitest';
import {
  EXC_HARDFAULT,
  EXC_NMI,
  EXC_PENDSV,
  EXC_RESET,
  EXC_SVCALL,
  EXC_SYSTICK,
  ICSR_NMIPENDSET,
  ICSR_PENDSTCLR,
  ICSR_PENDSTSET,
  ICSR_PENDSVCLR,
  ICSR_PENDSVSET,
  LOWEST_PRIORITY,
  Nvic,
} from './nvic.js';

/** onChange로 받은 newlyPending 값을 순서대로 모은다. */
function createNvic() {
  const changes: boolean[] = [];
  const nvic = new Nvic((newlyPending) => changes.push(newlyPending));
  return { nvic, changes };
}

/** IRQ를 enable하고 우선순위를 정한다. */
function enableIrq(nvic: Nvic, irq: number, priority = 0) {
  nvic.enable(1 << irq);
  nvic.writeIpr(irq >> 2, priority << (8 * (irq & 3) + 6));
}

describe('Nvic: 라인과 pending 래치', () => {
  it('라인이 low에서 high로 오르면 pending이 되고 새 pending으로 알린다', () => {
    const { nvic, changes } = createNvic();
    nvic.setLine(3, true);
    expect(nvic.pending).toBe(1 << 3);
    expect(changes).toEqual([true]);
  });

  it('라인이 low로 내려가도 pending은 남고 알리지 않는다', () => {
    const { nvic, changes } = createNvic();
    nvic.setLine(3, true);
    changes.length = 0;
    nvic.setLine(3, false);
    expect(nvic.pending).toBe(1 << 3);
    expect(changes).toEqual([]);
  });

  it('이미 pending인 IRQ의 라인을 다시 올려도 알리지 않는다', () => {
    const { nvic, changes } = createNvic();
    nvic.setLine(3, true);
    changes.length = 0;
    nvic.setLine(3, true);
    expect(changes).toEqual([]);
  });

  it('ICPR은 라인이 low인 IRQ의 pending을 지운다', () => {
    const { nvic } = createNvic();
    nvic.setPending(1 << 5);
    nvic.clearPending(1 << 5);
    expect(nvic.pending).toBe(0);
  });

  it('ICPR은 처리 중이 아니고 라인이 high인 IRQ의 pending을 지우지 않는다', () => {
    const { nvic } = createNvic();
    nvic.setLine(5, true);
    nvic.clearPending(1 << 5);
    expect(nvic.pending).toBe(1 << 5);
  });

  it('ISPR은 이미 pending이 아닌 IRQ를 세울 때만 새 pending으로 알린다', () => {
    const { nvic, changes } = createNvic();
    nvic.setPending(1 << 5);
    nvic.setPending(1 << 5);
    expect(changes).toEqual([true, false]);
  });

  it('ISER는 알리고 ICER는 알리지 않는다', () => {
    const { nvic, changes } = createNvic();
    nvic.enable(0b11);
    nvic.disable(0b01);
    expect(nvic.enabled).toBe(0b10);
    expect(changes).toEqual([false]);
  });
});

describe('Nvic: take와 activate·deactivate', () => {
  it('enable된 pending IRQ를 돌려주고, activate 전에는 pending을 지우지 않는다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 4);
    nvic.setPending(1 << 4);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(16 + 4);
    expect(nvic.pending).toBe(1 << 4);
  });

  it('activate는 pending을 지운다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 4);
    nvic.setPending(1 << 4);
    nvic.activate(4);
    expect(nvic.pending).toBe(0);
  });

  it('enable되지 않은 IRQ는 돌려주지 않는다', () => {
    const { nvic } = createNvic();
    nvic.setPending(1 << 4);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(0);
  });

  it('실행 우선순위와 같거나 낮은 예외는 돌려주지 않는다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 4, 2);
    nvic.setPending(1 << 4);
    expect(nvic.take(2)).toBe(0);
    expect(nvic.take(3)).toBe(16 + 4);
  });

  it('시스템 예외는 돌려줄 때 pending을 지운다', () => {
    const { nvic } = createNvic();
    nvic.writeIcsr(ICSR_PENDSVSET);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(EXC_PENDSV);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(0);
  });

  it('deactivate는 라인이 아직 high이면 다시 pending으로 만들고 새 pending으로 알린다', () => {
    const { nvic, changes } = createNvic();
    enableIrq(nvic, 4);
    nvic.setLine(4, true);
    nvic.activate(4);
    changes.length = 0;
    nvic.deactivate(4);
    expect(nvic.pending).toBe(1 << 4);
    expect(changes).toEqual([true]);
  });

  it('deactivate는 라인이 low이면 pending을 만들지 않는다', () => {
    const { nvic, changes } = createNvic();
    enableIrq(nvic, 4);
    nvic.setLine(4, true);
    nvic.activate(4);
    nvic.setLine(4, false);
    changes.length = 0;
    nvic.deactivate(4);
    expect(nvic.pending).toBe(0);
    expect(changes).toEqual([]);
  });

  it('처리 중인 IRQ는 라인이 high여도 같은 레벨을 다시 써서는 pending이 되지 않는다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 4);
    nvic.setLine(4, true);
    nvic.activate(4);
    nvic.setLine(4, true);
    expect(nvic.pending).toBe(0);
  });

  it('처리 중인 IRQ의 라인이 low를 거쳐 다시 high가 되면 pending이 된다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 4);
    nvic.setLine(4, true);
    nvic.activate(4);
    nvic.setLine(4, false);
    nvic.setLine(4, true);
    expect(nvic.pending).toBe(1 << 4);
  });

  it('처리 중인 IRQ는 라인이 high여도 ICPR로 pending을 지운다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 4);
    nvic.setLine(4, true);
    nvic.activate(4);
    nvic.setPending(1 << 4);
    nvic.clearPending(1 << 4);
    expect(nvic.pending).toBe(0);
  });
});

describe('Nvic: 우선순위 선택', () => {
  it('같은 우선순위에서는 SVCall, PendSV, SysTick, 낮은 번호 IRQ 순이다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 3);
    nvic.setPending(1 << 3);
    nvic.writeIcsr(ICSR_PENDSTSET | ICSR_PENDSVSET);
    nvic.pendSvCall();
    expect(nvic.vectPending).toBe(EXC_SVCALL);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(EXC_SVCALL);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(EXC_PENDSV);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(EXC_SYSTICK);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(16 + 3);
  });

  it('NMI가 가장 먼저이고 실행 우선순위가 HardFault여도 돌려준다', () => {
    const { nvic } = createNvic();
    nvic.writeIcsr(ICSR_NMIPENDSET | ICSR_PENDSVSET);
    expect(nvic.take(-1)).toBe(EXC_NMI);
    expect(nvic.take(-1)).toBe(0);
  });

  it('우선순위 값이 작은 쪽이 번호와 무관하게 먼저다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 2, 1);
    enableIrq(nvic, 7, 0);
    nvic.setPending((1 << 2) | (1 << 7));
    expect(nvic.vectPending).toBe(16 + 7);
  });

  it('SHPR3 우선순위로 SysTick이 IRQ보다 앞설 수 있다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 1, 1);
    nvic.setPending(1 << 1);
    nvic.writeIcsr(ICSR_PENDSTSET);
    nvic.shpr3 = 0;
    expect(nvic.vectPending).toBe(EXC_SYSTICK);
    nvic.shpr3 = 2 << 30;
    expect(nvic.vectPending).toBe(16 + 1);
  });

  it('vectPending은 pending이 없으면 0이다', () => {
    const { nvic } = createNvic();
    expect(nvic.vectPending).toBe(0);
  });
});

describe('Nvic: exceptionPriority', () => {
  it('Reset·NMI·HardFault는 고정이고 나머지는 레지스터에서 읽는다', () => {
    const { nvic } = createNvic();
    nvic.shpr2 = 1 << 30;
    nvic.shpr3 = (2 << 22) | (3 << 30);
    enableIrq(nvic, 9, 2);
    expect(nvic.exceptionPriority(EXC_RESET)).toBe(-3);
    expect(nvic.exceptionPriority(EXC_NMI)).toBe(-2);
    expect(nvic.exceptionPriority(EXC_HARDFAULT)).toBe(-1);
    expect(nvic.exceptionPriority(EXC_SVCALL)).toBe(1);
    expect(nvic.exceptionPriority(EXC_PENDSV)).toBe(2);
    expect(nvic.exceptionPriority(EXC_SYSTICK)).toBe(3);
    expect(nvic.exceptionPriority(16 + 9)).toBe(2);
    expect(nvic.exceptionPriority(0)).toBe(LOWEST_PRIORITY);
  });
});

describe('Nvic: IPR과 SHPR', () => {
  it('IPR 쓰기는 읽을 때 같은 값으로 나오고 새 pending 없이 알린다', () => {
    const { nvic, changes } = createNvic();
    nvic.writeIpr(1, 0xc0804000);
    expect(nvic.readIpr(1) >>> 0).toBe(0xc0804000);
    expect(changes).toEqual([false]);
  });

  it('SHPR 쓰기는 새 pending 없이 알린다', () => {
    const { nvic, changes } = createNvic();
    nvic.shpr2 = 0xc0000000;
    nvic.shpr3 = 0xc0c00000;
    expect(changes).toEqual([false, false]);
    expect(nvic.shpr2).toBe(0xc0000000);
    expect(nvic.shpr3).toBe(0xc0c00000);
  });
});

describe('Nvic: ICSR', () => {
  it('pending 세우기는 한 번만 알리고, 이미 pending이면 새 pending이 아니다', () => {
    const { nvic, changes } = createNvic();
    nvic.writeIcsr(ICSR_NMIPENDSET | ICSR_PENDSVSET | ICSR_PENDSTSET);
    nvic.writeIcsr(ICSR_PENDSVSET);
    expect(changes).toEqual([true, false]);
  });

  it('clear는 pending을 지우고 알리지 않는다', () => {
    const { nvic, changes } = createNvic();
    nvic.writeIcsr(ICSR_PENDSVSET | ICSR_PENDSTSET);
    changes.length = 0;
    nvic.writeIcsr(ICSR_PENDSVCLR | ICSR_PENDSTCLR);
    expect(changes).toEqual([]);
    expect(nvic.readIcsr(0) & (ICSR_PENDSVSET | ICSR_PENDSTSET)).toBe(0);
  });

  it('읽기는 pending 비트, ISRPENDING, VECTPENDING, 넘겨받은 VECTACTIVE를 합친다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 6);
    nvic.setPending(1 << 6);
    nvic.writeIcsr(ICSR_PENDSTSET);
    const icsr = nvic.readIcsr(16 + 2);
    expect(icsr & ICSR_PENDSTSET).not.toBe(0);
    expect((icsr >>> 22) & 1).toBe(1);
    expect((icsr >>> 12) & 0x1ff).toBe(EXC_SYSTICK);
    expect(icsr & 0x1ff).toBe(16 + 2);
  });

  it('enable되지 않은 IRQ는 ISRPENDING과 VECTPENDING에 나타나지 않는다', () => {
    const { nvic } = createNvic();
    nvic.setPending(1 << 6);
    const icsr = nvic.readIcsr(0);
    expect((icsr >>> 22) & 1).toBe(0);
    expect((icsr >>> 12) & 0x1ff).toBe(0);
  });

  it('SVC 명령이 세우는 pendSvCall은 알리지 않는다', () => {
    const { nvic, changes } = createNvic();
    nvic.pendSvCall();
    expect(changes).toEqual([]);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(EXC_SVCALL);
  });

  it('pendSysTick은 SysTick을 세우고 새 pending으로 알린다', () => {
    const { nvic, changes } = createNvic();
    nvic.pendSysTick();
    nvic.pendSysTick();
    expect(changes).toEqual([true, false]);
  });
});

describe('Nvic: NMI 신호', () => {
  it('마스크한 IRQ 라인이 low에서 high로 오르면 NMI가 pending이 된다', () => {
    const { nvic, changes } = createNvic();
    nvic.nmiMask = 1 << 3;
    nvic.setLine(3, true);
    expect(changes).toEqual([true, true]);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(EXC_NMI);
  });

  it('마스크하지 않은 라인은 NMI를 만들지 않는다', () => {
    const { nvic } = createNvic();
    nvic.nmiMask = 1 << 3;
    nvic.setLine(4, true);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(0);
  });

  it('라인이 이미 high인 상태에서 마스크를 켜면 NMI가 pending이 된다', () => {
    const { nvic } = createNvic();
    nvic.setLine(3, true);
    nvic.nmiMask = 1 << 3;
    expect(nvic.take(LOWEST_PRIORITY)).toBe(EXC_NMI);
  });

  it('신호가 high로 남아 있으면 마스크를 다시 써도 NMI를 다시 세우지 않는다', () => {
    const { nvic } = createNvic();
    nvic.nmiMask = 1 << 3;
    nvic.setLine(3, true);
    nvic.take(LOWEST_PRIORITY);
    nvic.nmiMask = (1 << 3) | (1 << 4);
    expect(nvic.take(LOWEST_PRIORITY)).toBe(0);
  });

  it('nmiMask를 읽으면 쓴 값이 나온다', () => {
    const { nvic } = createNvic();
    nvic.nmiMask = 0x15;
    expect(nvic.nmiMask).toBe(0x15);
  });
});

describe('Nvic.reset()', () => {
  it('enable·우선순위·SHPR·시스템 예외 pending·active를 지운다', () => {
    const { nvic } = createNvic();
    enableIrq(nvic, 4, 3);
    nvic.shpr2 = 0xc0000000;
    nvic.shpr3 = 0xc0c00000;
    nvic.writeIcsr(ICSR_PENDSVSET | ICSR_PENDSTSET);
    nvic.pendSvCall();
    nvic.setLine(4, true);
    nvic.activate(4);
    nvic.reset();
    expect(nvic.enabled).toBe(0);
    expect(nvic.shpr2).toBe(0);
    expect(nvic.shpr3).toBe(0);
    expect(nvic.readIpr(1)).toBe(0);
    expect(nvic.readIcsr(0) & (ICSR_PENDSVSET | ICSR_PENDSTSET)).toBe(0);
    // active가 지워져 라인이 high인 4번이 다시 pending이 된다
    expect(nvic.pending).toBe(1 << 4);
  });

  it('라인이 high인 IRQ만 pending으로 남긴다', () => {
    const { nvic } = createNvic();
    nvic.setLine(2, true);
    nvic.setPending(1 << 7);
    nvic.reset();
    expect(nvic.pending).toBe(1 << 2);
  });

  it('NMI 신호가 high로 남아 있으면 NMI가 pending으로 남는다', () => {
    const { nvic } = createNvic();
    nvic.nmiMask = 1 << 3;
    nvic.setLine(3, true);
    nvic.take(LOWEST_PRIORITY);
    nvic.reset();
    expect(nvic.take(LOWEST_PRIORITY)).toBe(EXC_NMI);
  });

  it('nmiMask는 지우지 않는다', () => {
    const { nvic } = createNvic();
    nvic.nmiMask = 0x8;
    nvic.reset();
    expect(nvic.nmiMask).toBe(0x8);
  });

  it('리셋은 코어에 알리지 않는다', () => {
    const { nvic, changes } = createNvic();
    nvic.setLine(2, true);
    changes.length = 0;
    nvic.reset();
    expect(changes).toEqual([]);
  });
});
