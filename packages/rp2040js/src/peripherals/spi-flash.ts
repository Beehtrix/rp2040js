/**
 * QSPI에 붙은 외장 NOR flash 모델. W25Q080 계열의 표준 SPI 명령 일부만 지원한다.
 * 쓰기·지우기는 시뮬레이션 목적으로 즉시 끝난다(WIP는 항상 0).
 * 명령은 CS가 내려갈 때 시작하고, CS가 올라갈 때 확정한다.
 */

const CMD_WRITE_STATUS = 0x01;
const CMD_PAGE_PROGRAM = 0x02;
const CMD_READ_DATA = 0x03;
const CMD_WRITE_DISABLE = 0x04;
const CMD_READ_STATUS1 = 0x05;
const CMD_WRITE_ENABLE = 0x06;
const CMD_SECTOR_ERASE_4K = 0x20;
const CMD_READ_STATUS2 = 0x35;
const CMD_BLOCK_ERASE_32K = 0x52;
const CMD_CHIP_ERASE_60 = 0x60;
const CMD_BLOCK_ERASE_64K = 0xd8;
const CMD_CHIP_ERASE_C7 = 0xc7;

const STATUS1_WEL = 1 << 1;
// QE(Quad Enable)는 켜진 채로 시작한다. 부트 2단계가 QE를 확인하고 꺼져 있을 때만 상태 레지스터를 쓰기 때문이다.
const STATUS2_QE = 1 << 1;

const PAGE_SIZE = 256;

const ERASE_BLOCK_SIZES = new Map([
  [CMD_SECTOR_ERASE_4K, 4 * 1024],
  [CMD_BLOCK_ERASE_32K, 32 * 1024],
  [CMD_BLOCK_ERASE_64K, 64 * 1024],
]);

export class SPIFlash {
  private status1 = 0;
  private status2 = STATUS2_QE;
  private selected = false;
  // READ DATA 데이터 단계에서 내보낸 바이트 수
  private readOffset = 0;
  // 이번 CS 구간에서 받은 바이트. 첫 바이트가 명령이다. READ DATA는 명령과 주소 4바이트만 저장한다.
  private received: number[] = [];
  // page program이 받은 바이트. 256바이트 페이지 안에서 감기며, 같은 자리는 나중 값이 이긴다.
  private readonly pageBuffer = new Int16Array(PAGE_SIZE);

  constructor(private readonly data: Uint8Array) {}

  /**
   * 칩 리셋(전원 재인가)에서 휘발성 상태만 지운다. flash 데이터와 비휘발 상태 비트(QE 등)는 그대로다.
   * 받던 명령은 확정하지 않고 버린다.
   */
  reset() {
    this.status1 &= ~STATUS1_WEL;
    this.selected = false;
    this.received = [];
    this.readOffset = 0;
    this.pageBuffer.fill(-1);
  }

  get writeEnabled() {
    return !!(this.status1 & STATUS1_WEL);
  }

  /** CS가 내려간다. 새 명령이 시작한다. */
  select() {
    if (this.selected) {
      return;
    }
    this.selected = true;
    this.received = [];
    this.readOffset = 0;
    this.pageBuffer.fill(-1);
  }

  /** CS가 올라간다. 받은 명령을 확정한다. */
  deselect() {
    if (!this.selected) {
      return;
    }
    this.selected = false;
    this.commit();
    this.received = [];
  }

  /** MOSI 바이트 하나를 받고 같은 시간에 나오는 MISO 바이트를 돌려준다. CS가 올라가 있으면 무시한다. */
  transfer(byte: number) {
    if (!this.selected) {
      return 0xff;
    }
    const { received } = this;
    const command = received[0];
    let response = 0;
    if (received.length >= 1) {
      if (command === CMD_READ_STATUS1) {
        response = this.status1;
      } else if (command === CMD_READ_STATUS2) {
        response = this.status2;
      } else if (command === CMD_READ_DATA && received.length >= 4) {
        // 주소 3바이트 뒤부터 데이터를 내보낸다. 주소는 바이트마다 오르고 flash 끝에서 0번지로 감긴다.
        // 긴 읽기에서 배열이 커지지 않도록 데이터 단계의 MOSI 바이트는 저장하지 않는다.
        const { data } = this;
        return data[(this.address(received) + this.readOffset++) % data.length];
      }
    }
    received.push(byte & 0xff);
    if (command === CMD_PAGE_PROGRAM && received.length > 4) {
      // 주소 3바이트 뒤가 데이터다. 주소의 페이지 안 위치부터 쓰고 페이지 끝에서 처음으로 감는다.
      const dataIndex = received.length - 5;
      const address = this.address(received);
      this.pageBuffer[((address & (PAGE_SIZE - 1)) + dataIndex) & (PAGE_SIZE - 1)] = byte & 0xff;
    }
    return response;
  }

  private address(received: number[]) {
    return ((received[1] << 16) | (received[2] << 8) | received[3]) >>> 0;
  }

  private commit() {
    const { received } = this;
    const command = received[0];
    switch (command) {
      case CMD_WRITE_ENABLE:
        this.status1 |= STATUS1_WEL;
        return;
      case CMD_WRITE_DISABLE:
        this.status1 &= ~STATUS1_WEL;
        return;
      case CMD_WRITE_STATUS:
        // 쓰기 가능한 비트만 반영한다. WEL은 하드웨어가 직접 관리한다.
        if (this.writeEnabled && received.length >= 2) {
          this.status1 = (received[1] & 0xfc) | (this.status1 & 0x03);
          if (received.length >= 3) {
            this.status2 = received[2];
          }
          this.status1 &= ~STATUS1_WEL;
        }
        return;
      case CMD_PAGE_PROGRAM:
        this.commitPageProgram();
        return;
      case CMD_SECTOR_ERASE_4K:
      case CMD_BLOCK_ERASE_32K:
      case CMD_BLOCK_ERASE_64K:
        if (this.writeEnabled && received.length === 4) {
          const size = ERASE_BLOCK_SIZES.get(command) ?? 0;
          const start = this.address(received) & ~(size - 1);
          this.data.fill(0xff, start, start + size);
          this.status1 &= ~STATUS1_WEL;
        }
        return;
      case CMD_CHIP_ERASE_60:
      case CMD_CHIP_ERASE_C7:
        if (this.writeEnabled && received.length === 1) {
          this.data.fill(0xff);
          this.status1 &= ~STATUS1_WEL;
        }
        return;
    }
  }

  private commitPageProgram() {
    const { received, pageBuffer, data } = this;
    // 주소 3바이트와 데이터 1바이트 이상을 받아야 프로그램한다.
    if (!this.writeEnabled || received.length < 5) {
      return;
    }
    const pageStart = this.address(received) & ~(PAGE_SIZE - 1);
    for (let index = 0; index < PAGE_SIZE; index++) {
      const value = pageBuffer[index];
      if (value >= 0 && pageStart + index < data.length) {
        // NOR flash는 비트를 1에서 0으로만 바꾼다.
        data[pageStart + index] &= value;
      }
    }
    this.status1 &= ~STATUS1_WEL;
  }
}
