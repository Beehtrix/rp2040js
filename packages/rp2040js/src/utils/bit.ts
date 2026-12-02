export function bit(n: number) {
  return 1 << n;
}

export function s32(n: number) {
  return n | 0;
}

export function u32(n: number) {
  return n >>> 0;
}

/** 32비트 값의 비트 순서를 뒤집는다. 결과는 부호 없는 수다. */
export function bitReverse(x: number) {
  x = ((x & 0x55555555) << 1) | ((x & 0xaaaaaaaa) >>> 1);
  x = ((x & 0x33333333) << 2) | ((x & 0xcccccccc) >>> 2);
  x = ((x & 0x0f0f0f0f) << 4) | ((x & 0xf0f0f0f0) >>> 4);
  x = ((x & 0x00ff00ff) << 8) | ((x & 0xff00ff00) >>> 8);
  x = ((x & 0x0000ffff) << 16) | ((x & 0xffff0000) >>> 16);
  return x >>> 0;
}
