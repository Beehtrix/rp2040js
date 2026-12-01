export class FIFO {
  readonly buffer: Uint32Array;

  private start = 0;
  private used = 0;
  private limit: number;

  constructor(size: number) {
    this.buffer = new Uint32Array(size);
    this.limit = size;
  }

  /** 항목을 담을 수 있는 최대 개수. 기본값은 버퍼 크기다. */
  get size() {
    return this.limit;
  }

  get capacity() {
    return this.limit;
  }

  /**
   * 담을 수 있는 개수를 바꾼다(0 ~ 버퍼 크기). 저장된 항목은 모두 버린다.
   * PIO의 FJOIN처럼 한 버퍼를 나눠 쓰는 FIFO가 깊이를 바꿀 때 쓴다.
   */
  set capacity(value: number) {
    this.limit = Math.max(0, Math.min(value, this.buffer.length));
    this.start = 0;
    this.used = 0;
  }

  get itemCount() {
    return this.used;
  }

  push(value: number) {
    const { length } = this.buffer;
    const { start, used } = this;
    if (this.used < this.limit) {
      this.buffer[(start + used) % length] = value;
      this.used++;
    }
  }

  pull() {
    const { start, used } = this;
    const { length } = this.buffer;
    if (used) {
      this.start = (start + 1) % length;
      this.used--;
      return this.buffer[start];
    }
    return 0;
  }

  peek() {
    return this.used ? this.buffer[this.start] : 0;
  }

  reset() {
    this.used = 0;
  }

  get empty() {
    return this.used == 0;
  }

  get full() {
    return this.used >= this.limit;
  }

  get items() {
    const { start, used, buffer } = this;
    const { length } = buffer;
    const result = [];
    for (let i = 0; i < used; i++) {
      result[i] = buffer[(start + i) % length];
    }
    return result;
  }
}
