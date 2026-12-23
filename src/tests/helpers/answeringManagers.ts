/**
 * Managers that answer every call with nothing - an acknowledged one with nothing cached - for a part of the UI whose
 * own work a test looks at, not what it asks for. `answers`, by `'manager.method'`, gives what such a call answers
 * (from its arguments, so a test can tell what was asked for), the acknowledged call's included
 */
export function makeAnsweringManagers(answers: Record<string, (...args: any[]) => unknown> = {}) {
  const managerOf = (name: PropertyKey, acknowledged: boolean) => new Proxy({}, {
    get: (_target, method) => async(...args: any[]) => {
      const answer = answers[`${String(name)}.${String(method)}`]?.(...args);
      return acknowledged ? {cached: true, result: answer} : answer;
    }
  });
  return new Proxy({}, {
    get: (_target, key) => key === 'acknowledged' ?
      new Proxy({}, {get: (_target, name) => managerOf(name, true)}) :
      managerOf(key, false)
  });
}
