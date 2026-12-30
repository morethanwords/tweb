// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import pressKey from '@/tests/helpers/pressKey';
import referencePhoto from '@/tests/helpers/referencePhoto';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

let AppMediaViewer: typeof import('@components/mediaViewer').default;

beforeAll(async() => {
  stubComponentGlobals();
  registerHotReloadGuard({appImManager: {} as any});
  ({default: AppMediaViewer} = await import('@components/mediaViewer'));
}, 120_000);

test.each([
  ['ltr', 2, 'ArrowRight'],
  ['rtl', 0, 'ArrowLeft'],
  ['ltr', 1, undefined]
] as const)('opening the last rendered photo in %s with a search offset of %i', async(dir, offsetIdOffset, nextKey) => {
  const peerId = 7;
  const photos: Message.message[] = [300, 200, 100].map((mid) => ({
    _: 'message', id: mid, mid, peerId, fromId: peerId, date: 1, pFlags: {}, message: '',
    peer_id: {_: 'peerUser', user_id: peerId},
    media: {_: 'messageMediaPhoto', pFlags: {}, photo: referencePhoto(String(mid), [])}
  }));
  const message = photos[nextKey ? 1 : 0];
  const getHistory = vi.fn(async(options: {offsetId: number, backLimit?: number, needRealOffsetIdOffset?: boolean}) => {
    const {offsetId, backLimit, needRealOffsetIdOffset} = options;
    if(needRealOffsetIdOffset) return {count: photos.length, history: [offsetId], offsetIdOffset};
    const messages = photos.filter(({id}) => !offsetId || (backLimit ? id >= offsetId : id < offsetId));
    return {count: photos.length, messages, history: messages.map(({id}) => id)};
  });
  const managers = rootScope.managers;
  const direction = document.documentElement.dir;
  onTestFinished(() => {
    document.documentElement.dir = direction;
    rootScope.managers = managers;
  });
  document.documentElement.dir = dir;
  rootScope.managers = {
    appPeersManager: {noForwards: async() => false},
    thumbsStorage: {getCacheContext: async() => ({})},
    appMessagesIdsManager: {incrementMessageId: async(mid: number, by: number) => mid + by},
    appMessagesManager: {
      canForward: async() => true,
      canDeleteMessage: async() => false,
      getHistory,
      getMessageByPeer: async(_: PeerId, mid: number) => photos.find(({id}) => id === mid),
      filterMessagesByInputFilterFromStorage: async(_: string, mids: number[]) => photos.filter(({id}) => mids.includes(id))
    }
  } as any;
  const viewer = new AppMediaViewer().setSearchContext({peerId, inputFilter: {_: 'inputMessagesFilterPhotoVideo'}, useSearch: true});
  viewer['lazyLoadQueue'].lock();
  Object.assign(viewer, {
    setAuthorInfo: async() => {},
    setMoverToTarget: async() => ({onAnimationEnd: Promise.resolve()})
  });
  onTestFinished(() => viewer.close());

  await viewer.openMedia({message, reverse: true, target: document.createElement('img')});
  await pause(0);
  expect(viewer['listLoader'].previous.map(({mid}) => mid)).toEqual(nextKey ? [100] : [100, 200]);
  expect(viewer['buttons'].next.classList.contains('hide')).toBe(!nextKey);
  if(nextKey) {
    pressKey(document.body, nextKey);
    await pause(0);
    expect(viewer.target?.message).toBe(photos[0]);
  } else {
    const newer = getHistory.mock.calls.filter(([options]) => options.backLimit && !options.needRealOffsetIdOffset);
    expect(newer).toHaveLength(0);

    const arrived: Message.message = {...photos[0], id: 400, mid: 400, media: {_: 'messageMediaPhoto', pFlags: {}, photo: referencePhoto('400', [])}};
    photos.unshift(arrived);
    rootScope.dispatchEventSingle('history_multiappend', arrived);
    await pause(0);
    expect(viewer['buttons'].next.classList.contains('hide')).toBe(false);
    pressKey(document.body, 'ArrowRight');
    await pause(0);
    expect(viewer.target?.message).toBe(arrived);
  }
});
