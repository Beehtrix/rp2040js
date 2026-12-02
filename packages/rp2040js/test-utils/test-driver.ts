export interface ICortexRegisters {
  r0: number;
  r1: number;
  r2: number;
  r3: number;
  r4: number;
  r5: number;
  r6: number;
  r7: number;
  r8: number;
  r9: number;
  r10: number;
  r11: number;
  r12: number;
  sp: number;
  lr: number;
  pc: number;
  xPSR: number;
  MSP: number;
  PSP: number;
  PRIMASK: number;
  CONTROL: number;

  N: boolean;
  Z: boolean;
  C: boolean;
  V: boolean;
}

export type ICortexRegisterName = keyof ICortexRegisters;

export interface ICortexTestDriver {
  init(): Promise<void>;
  setPC(pcValue: number): Promise<void>;
  writeUint8(address: number, value: number): Promise<void>;
  writeUint16(address: number, value: number): Promise<void>;
  writeUint32(address: number, value: number): Promise<void>;
  setRegisters(registers: Partial<ICortexRegisters>): Promise<void>;
  singleStep(): Promise<void>;
  readRegisters(): Promise<ICortexRegisters>;
  readUint8(address: number): Promise<number>;
  readUint16(address: number): Promise<number>;
  readUint32(address: number): Promise<number>;
  readInt32(address: number): Promise<number>;
  /**
   * CPU를 실행하지 않고 clk_sys를 `cycles` 사이클 진행시킨다. 주변장치의 알람과 PIO 같은 시계 구동 블록이 대상이다.
   * 실물 드라이버는 칩이 스스로 진행하므로 같은 시간만큼 기다린다.
   */
  advanceClock(cycles: number): Promise<void>;
  tearDown(): Promise<void>;
}
