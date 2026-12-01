import { BasePeripheral, Peripheral } from './peripheral.js';

// 레지스터 오프셋(데이터시트 표 189)
const VREG = 0x00;
const BOD = 0x04;
const CHIP_RESET = 0x08;

// VREG 필드(표 190)
const VREG_ROK = 1 << 12;
const VREG_HIZ = 1 << 1;
const VREG_EN = 1 << 0;
// VSEL[7:4]·HIZ·EN만 쓸 수 있다.
const VREG_WRITE_BITS = 0xf3;
// VSEL=0xb(1.10V), EN=1. ROK(표 190 리셋 열 0)는 읽을 때 모드로 계산한다.
const VREG_RESET = 0xb1;

// BOD 필드(표 191). VSEL[7:4]·EN만 쓸 수 있다.
const BOD_WRITE_BITS = 0xf1;
const BOD_RESET = 0x91; // VSEL=0x9(0.860V), EN=1

// CHIP_RESET 필드(표 192)
const PSM_RESTART_FLAG = 1 << 24;
const HAD_PSM_RESTART = 1 << 20;
const HAD_RUN = 1 << 16;
const HAD_POR = 1 << 8;

/**
 * 칩 수준 리셋의 원인(데이터시트 §2.12.7).
 * - `power-on`: 전원 인가 리셋 또는 brown-out 감지. `HAD_POR`을 세운다.
 * - `run`: RUN 핀. `HAD_RUN`을 세운다.
 * - `debug-port`: Rescue Debug Port. `HAD_PSM_RESTART`와 `PSM_RESTART_FLAG`를 세운다.
 */
export type ChipResetSource = 'power-on' | 'run' | 'debug-port';

/**
 * 전압 레귤레이터와 칩 수준 리셋 블록(VREG_AND_CHIP_RESET, 데이터시트 §2.10.6)이다.
 *
 * 전압과 전류는 모델링하지 않는다.
 * - VREG·BOD는 쓸 수 있는 필드만 저장한다. 레귤레이터 출력과 brown-out 감지에는 영향이 없다.
 * - `VREG.ROK`는 normal 모드(EN=1, HIZ=0)에서 바로 1이다. 출력 전압이 오르는 시간은 없다.
 *   §2.10.4는 high impedance 모드에서 ROK가 내려간다고 쓴다.
 *   shutdown 모드(EN=0)는 출력이 0V이므로 ROK를 0으로 둔다(가정).
 *
 * bootrom은 리셋 직후 `CHIP_RESET.PSM_RESTART_FLAG`를 읽는다.
 * 이 비트가 서 있으면 flash 부팅 대신 safe mode에 머문다(§2.12.6).
 */
export class RPVregAndChipReset extends BasePeripheral implements Peripheral {
  private vreg = VREG_RESET;
  private bod = BOD_RESET;
  // HAD_* 필드와 PSM_RESTART_FLAG. 표 192 리셋 열은 0이지만 생성을 전원 인가 리셋으로 보고 HAD_POR을 세운다(§2.12.7).
  private chipResetValue = HAD_POR;

  /**
   * 칩 수준 리셋을 이 블록에 적용한다. VREG·BOD를 리셋값으로 되돌리고 원인에 맞는 `HAD_*` 필드 하나만 세운다.
   * 코어와 다른 주변장치는 리셋하지 않는다.
   *
   * `PSM_RESTART_FLAG`는 다음과 같이 바뀐다.
   * - `debug-port`는 세운다(§2.12.6).
   * - `power-on`은 지운다. 표 192의 리셋값 0을 전원 인가 값으로 본다.
   * - `run`은 유지한다(가정). §2.13.1은 CHIP_RESET의 리셋 상태를 칩 수준 리셋 하위 시스템이 정한다고만 쓴다.
   */
  chipReset(source: ChipResetSource) {
    this.vreg = VREG_RESET;
    this.bod = BOD_RESET;
    const flag = this.chipResetValue & PSM_RESTART_FLAG;
    switch (source) {
      case 'power-on':
        this.chipResetValue = HAD_POR;
        break;
      case 'run':
        this.chipResetValue = HAD_RUN | flag;
        break;
      case 'debug-port':
        this.chipResetValue = HAD_PSM_RESTART | PSM_RESTART_FLAG;
        break;
    }
  }

  readUint32(offset: number) {
    switch (offset) {
      case VREG: {
        const normalMode = (this.vreg & (VREG_EN | VREG_HIZ)) === VREG_EN;
        return this.vreg | (normalMode ? VREG_ROK : 0);
      }
      case BOD:
        return this.bod;
      case CHIP_RESET:
        return this.chipResetValue;
    }
    return super.readUint32(offset);
  }

  writeUint32(offset: number, value: number) {
    switch (offset) {
      case VREG:
        this.vreg = value & VREG_WRITE_BITS;
        break;
      case BOD:
        this.bod = value & BOD_WRITE_BITS;
        break;
      case CHIP_RESET:
        // HAD_*는 읽기 전용이다. PSM_RESTART_FLAG는 쓴 원래 값(rawWriteValue)의 1인 비트로 지운다(표 192).
        this.chipResetValue &= ~(this.rawWriteValue & PSM_RESTART_FLAG);
        break;
      default:
        super.writeUint32(offset, value);
    }
  }
}
