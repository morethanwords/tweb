/**
 * `@components/monkeys/password` without its sticker: a container and a load that is done at once.
 * `vi.mock('@components/monkeys/password', () => import('@/tests/mocks/passwordMonkey'))`
 */
export default class PasswordMonkeyMock {
  public container = document.createElement('div');
  public load() {
    return Promise.resolve();
  }
  public remove() {}
}

export function preloadPasswordMonkey() {}
