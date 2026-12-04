export default function tsNow(seconds?: true) {
  const t = Date.now();
  return seconds ? t / 1000 | 0 : t;
}

/**
 * Now by the server's clock, in seconds: this device's moved by the server's offset to it (`TimeManager`'s; none when
 * it is not known)
 */
export function serverNow(serverTimeOffset: number) {
  return tsNow(true) + (serverTimeOffset || 0);
}

/** Now by the server's clock in milliseconds, as `Date.now()` is the device's */
export function serverNowMs(serverTimeOffset: number) {
  return Date.now() + (serverTimeOffset || 0) * 1000;
}
