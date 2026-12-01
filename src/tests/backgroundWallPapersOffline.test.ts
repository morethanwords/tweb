import '@/tests/mocks/chatInputIntegrationUi';
import {catchError, createRoot} from 'solid-js';
import {buildFromWallPapers} from '@components/sidebarLeft/tabs/background';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import rootScope from '@lib/rootScope';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import type {WallPaper} from '@layer';

const cached = [{_: 'wallPaper', id: '1', slug: 'one'}] as unknown as WallPaper[];

test('a wallpaper list that does not come offline leaves the grid built from the cache', async() => {
  vi.spyOn(console, 'error').mockImplementation(noop);
  vi.spyOn(ChatBackgroundStore, 'getCachedWallPapers').mockReturnValue(cached);
  rootScope.managers = {appThemesManager: {getWallPapers: vi.fn(() => Promise.reject(new Error('NETWORK_ERROR')))}} as any;
  const build = vi.fn();
  const errors: unknown[] = [];

  const dispose = createRoot((dispose) => {
    catchError(() => buildFromWallPapers(build), (err) => errors.push(err));
    return dispose;
  });
  await pause(20);
  dispose();

  expect(build).toHaveBeenCalledTimes(1);
  expect(build).toHaveBeenCalledWith(cached);
  expect(errors).toEqual([]);
});
