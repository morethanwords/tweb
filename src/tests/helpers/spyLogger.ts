export default function makeSpyLogger() {
  const log: any = Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn(), debug: vi.fn()});
  log.bindPrefix = () => log;
  return log;
}
