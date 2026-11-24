/**
 * A logger that says nothing: `log(...)`, `log.error`, `log.warn` and `log.debug`. A `vi.mock` factory, which runs
 * before the test's imports, takes it with `await import(...)`
 */
export default function makeSilentLogger() {
  return Object.assign(() => {}, {error: () => {}, warn: () => {}, debug: () => {}});
}
