export function getCurrentMicroseconds() {
  if (typeof performance != 'undefined') {
    return Math.floor(performance.now() * 1000);
  } else {
    // oxlint-disable-next-line eslint/no-eval -- 번들러가 require를 정적으로 해석하지 않게 eval로 감싼다.
    return Math.floor(eval('require')('perf_hooks').performance.now() * 1000);
  }
}

function leftPad(value: string, minLength: number, padChar = ' ') {
  if (value.length < minLength) {
    value = padChar + value;
  }
  return value;
}

function rightPad(value: string, minLength: number, padChar = ' ') {
  if (value.length < minLength) {
    value += padChar;
  }
  return value;
}

export function formatTime(date: Date) {
  const hours = leftPad(date.getHours().toString(), 2, '0');
  const minutes = leftPad(date.getMinutes().toString(), 2, '0');
  const seconds = leftPad(date.getSeconds().toString(), 2, '0');
  const milliseconds = rightPad(date.getMilliseconds().toString(), 3);
  return `${hours}:${minutes}:${seconds}.${milliseconds}`;
}
