import '@helpers/peerIdPolyfill';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import {count, like} from '@/tests/helpers/reactions';

test('saved tags that could not be had are asked for again, and kept once they are', async() => {
  const error = {type: 'NETWORK'};
  const tags = [{...count(like), _: 'savedReactionTag'}];
  const invokeApi = vi.fn()
  .mockRejectedValueOnce(error)
  .mockResolvedValue({_: 'messages.savedReactionTags', tags, hash: 0});
  const manager = Object.assign(new AppReactionsManager() as any, {
    savedReactionsTags: new Map(),
    apiManager: {invokeApi},
    rootScope: {dispatchEvent: vi.fn()}
  }) as AppReactionsManager;

  await expect(manager.getSavedReactionTags()).rejects.toBe(error);
  expect(await manager.getSavedReactionTags()).toEqual(tags);
  expect(await manager.getSavedReactionTags()).toEqual(tags);
  expect(invokeApi).toHaveBeenCalledTimes(2);
});
