// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, expect, test, vi} from 'vitest';

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  history.replaceState(null, '', '/');
});

async function openPageOn(hash: string) {
  history.replaceState(null, '', '/' + hash);
  const {AppNavigationController} = await import('@components/appNavigationController');
  return new AppNavigationController();
}

test('the chat the page was opened on is still in the address when the app reloads itself', async() => {
  const controller = await openPageOn('#@bobby');
  controller.overrideHash('@bobby');
  controller.reload();
  expect(location.hash).toBe('#@bobby');
});

test('a chat closed since is not', async() => {
  const controller = await openPageOn('#@bobby');
  controller.overrideHash('@bobby');
  controller.overrideHash();
  controller.reload();
  expect(location.hash).toBe('');
});
