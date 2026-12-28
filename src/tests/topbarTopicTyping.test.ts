// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import '@components/chat/chat';
import ChatTopbar from '@components/chat/topbar';
import {ChatType} from '@components/chat/chatType';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';

vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));

const TOPIC_ID = 5;

test.each([
  ['a group\'s forum', (100 as ChatId).toPeerId(true)],
  ['a bot\'s forum', (200 as UserId).toPeerId(false)]
])('the header of an open topic of %s shows who types in it, and in it alone', async(_, peerId) => {
  const typing = new Set<number | undefined>();
  const getPeerTyping = vi.fn(async(_peerId: PeerId, container?: HTMLElement, threadId?: number) => {
    if(!typing.has(threadId)) return;
    if(!container) {
      container = document.createElement('span');
      container.classList.add('peer-typing-container');
    }
    return container;
  });
  const subtitle = document.createElement('div');
  const topbar: any = Object.assign(Object.create(ChatTopbar.prototype), {
    subtitle,
    chat: {type: ChatType.Chat, peerId, threadId: TOPIC_ID, appImManager: {getPeerTyping}}
  });
  const setTyping = async(threadId: number | undefined, value: boolean) => {
    if(value) typing.add(threadId);
    else typing.delete(threadId);
    rootScope.dispatchEventSingle('peer_typings', {peerId, threadId, typings: []});
    await pause(0);
  };
  const shown = () => subtitle.querySelector('.peer-typing-container');

  const status = topbar.createStatus();
  (await status.prepare(true))();
  expect(subtitle.childElementCount).toBe(1);
  expect(shown()).toBeNull();

  getPeerTyping.mockClear();
  await setTyping(undefined, true);
  await setTyping(6, true);
  expect(getPeerTyping).not.toHaveBeenCalled();

  await setTyping(TOPIC_ID, true);
  const element = shown();
  expect(element).not.toBeNull();

  await setTyping(TOPIC_ID, true);
  expect(shown()).toBe(element);

  await setTyping(TOPIC_ID, false);
  expect(shown()).toBeNull();
  expect(subtitle.childElementCount).toBe(1);

  status.destroy();

  await setTyping(TOPIC_ID, true);
  const nextStatus = topbar.createStatus();
  const show = await nextStatus.prepare(true);
  await setTyping(TOPIC_ID, false);
  show();
  await pause(0);
  expect(shown()).toBeNull();

  nextStatus.destroy();
});
