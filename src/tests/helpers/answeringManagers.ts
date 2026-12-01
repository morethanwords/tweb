/**
 * Managers that answer every call with nothing - an acknowledged one with nothing cached - for a part of the UI whose
 * own work a test looks at, not what it asks for
 */
export function makeAnsweringManagers() {
  const managerOf = (answer: unknown) => new Proxy({}, {get: () => async() => answer});
  return new Proxy({}, {
    get: (_target, key) => key === 'acknowledged' ?
      new Proxy({}, {get: () => managerOf({cached: true, result: undefined})}) :
      managerOf(undefined)
  });
}
