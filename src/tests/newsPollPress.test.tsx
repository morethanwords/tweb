// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';

const None = vi.hoisted(() => (): null => null);
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@stores/peers', async(importOriginal) => ({
  ...await importOriginal<typeof import('@stores/peers')>(),
  usePeer: () => ({_: 'channel', id: 7, pFlags: {}})
}));
vi.mock('@stores/contentSettings', () => ({
  isAccountSensitiveBlocked: () => false,
  default: () => ({ignoredRestrictionReasons: () => new Set()}),
  usePageIgnoredRestrictionReasons: () => () => new Set()
}));
vi.mock('@components/avatarNew', () => ({AvatarNew: None, AvatarNewTsx: None, wrapPhotoToAvatar: vi.fn()}));
vi.mock('@components/peerTitleTsx', () => ({PeerTitleTsx: None}));
vi.mock('@components/peerColors', () => ({setPeerColorToElement: vi.fn()}));
vi.mock('@components/wrappers/photoTsx', () => ({default: None}));
vi.mock('@components/wrappers/videoTsx', () => ({default: None}));
vi.mock('@components/buttonMenuToggle', () => ({default: vi.fn()}));

import {NewsCardContext, NewsExpandedPost} from '@components/news/newsCard';

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
});

test('a press on a poll\'s answer votes and leaves News as it is; one on its question opens the channel', () => {
  const message = {_: 'message', mid: 1, peerId: (7 as ChatId).toPeerId(true), message: '', date: 1, pFlags: {}} as any as Message.message;
  const bubble = document.createElement('div');
  bubble.innerHTML = '<div class="poll-message-content"><div class="question">Is it?</div><div data-poll-option-idx="0"><div role="radio">Yes</div></div></div>';
  const bubbles = {take: () => ({element: bubble, promises: [] as Promise<any>[], destroy: () => {}}), prepare: async() => {}};
  const onOpen = vi.fn();
  dispose = render(() => (
    <NewsCardContext.Provider value={{bubbles: bubbles as any}}>
      <NewsExpandedPost post={{key: '7_1', message, parts: [message]}} now={() => 2} onOpen={onOpen} />
    </NewsCardContext.Provider>
  ), document.body);
  const press = (selector: string) => document.body.querySelector(selector)!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));

  press('[role="radio"]');
  expect(onOpen).not.toHaveBeenCalled();
  press('.question');
  expect(onOpen).toHaveBeenCalledOnce();
});
