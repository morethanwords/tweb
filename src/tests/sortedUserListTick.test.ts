// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {appDialogsManager: {createChatList: () => document.createElement('ul')}}
}));

afterEach(() => {
  vi.useRealTimers();
});

test('the statuses of a list taken off the page for a while go on once it is back', async() => {
  stubBrowserGlobals();
  const {default: SortedUserList} = await import('@components/sortedUserList');
  vi.useFakeTimers();
  const middlewareHelper = getMiddleware();
  const list = new SortedUserList({middleware: middlewareHelper.get(), managers: {} as any} as any);
  (list as any).elements.set(1, {id: 1 as PeerId});
  const update = vi.spyOn(list as any, '_updateList').mockImplementation(() => {});
  await vi.advanceTimersByTimeAsync(30e3);
  expect(update).not.toHaveBeenCalled();

  document.body.append(list.list);
  await vi.advanceTimersByTimeAsync(30e3);
  expect(update).toHaveBeenCalledTimes(1);

  middlewareHelper.destroy();
  await vi.advanceTimersByTimeAsync(60e3);
  expect(update).toHaveBeenCalledTimes(1);
});
