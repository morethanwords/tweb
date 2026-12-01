/**
 * A logger a test can look into: `log(...)`, `log.error`, `log.warn` and `log.debug` are spies, and `bindPrefix` gives
 * the same logger back
 */
export default function makeSpyLogger() {
  const log: any = Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn(), debug: vi.fn()});
  log.bindPrefix = () => log;
  return log;
}
