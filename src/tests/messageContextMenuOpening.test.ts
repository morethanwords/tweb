// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';
import flushTimers from '@/tests/helpers/flushTimers';
import Chat from '@components/chat/chat';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import contextMenuController from '@helpers/contextMenuController';
import {getMiddleware} from '@helpers/middleware';

vi.mock('@helpers/positionMenu', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/positionMenu')>(),
  default: () => {}
}));

const CHAT_PEER_ID = (1).toPeerId(false);
const FIRST_PEER_ID = (2).toPeerId(false);
const SECOND_PEER_ID = (3).toPeerId(false);

const openBtnMenu = vi.spyOn(contextMenuController, 'openBtnMenu');

afterEach(() => {
  contextMenuController.close();
  openBtnMenu.mockClear();
  document.body.replaceChildren();
});

function setup() {
  const middlewareHelper = getMiddleware();
  const appImManager: {chat?: unknown} = {};
  const mentionUser = vi.fn();
  // * what the first menu waits for
  const firstReady = deferred<any>();
  const chat = appImManager.chat = Object.assign(Object.create(Chat.prototype), {
    appImManager,
    middlewareHelper,
    peerId: CHAT_PEER_ID,
    type: ChatType.Chat,
    appConfig: {freeze_since_date: 1},
    input: {mentionUser},
    selection: {isSelecting: false, canSelectBubble: () => true, isMidSelected: () => false},
    bubbles: {getAvatarAuthorRank: (): undefined => undefined, toggleActiveBubble: () => {}},
    canSend: vi.fn(async() => true).mockReturnValueOnce(firstReady.promise),
    getMidsByMid: vi.fn(async(_peerId: PeerId, mid: number) => [mid]).mockReturnValueOnce(firstReady.promise),
    getMessageByPeer: (peerId: PeerId, mid: number) => ({_: 'message', peerId, mid, message: '', pFlags: {}})
  });

  const menu = new ChatContextMenu(chat, {
    appPeersManager: {isAnyGroup: async() => false, isBroadcast: async() => false},
    appMessagesManager: {canForward: async() => true}
  } as any);

  const rightClick = (element: HTMLElement) => {
    document.body.append(element);
    element.addEventListener('contextmenu', menu.onContextMenu);
    element.firstElementChild!.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
    return flushTimers();
  };

  return {
    menu: menu as any,
    mentionUser,
    firstReady,
    clickAvatar: (peerId: PeerId) => {
      const avatar = document.createElement('div');
      avatar.className = 'bubbles-group-avatar';
      avatar.dataset.peerId = '' + peerId;
      avatar.append(document.createElement('span'));
      return rightClick(avatar);
    },
    clickMessage: (mid: number) => {
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      bubble.dataset.mid = '' + mid;
      bubble.dataset.peerId = '' + CHAT_PEER_ID;
      const wrapper = document.createElement('div');
      wrapper.className = 'bubble-content-wrapper';
      bubble.append(wrapper);
      return rightClick(bubble);
    },
    // * what `Chat.setPeer` does first
    goToOtherPeer: () => middlewareHelper.clean(),
    openChatOnTop: () => appImManager.chat = {middlewareHelper: getMiddleware()}
  };
}

function clickMention() {
  const item = Array.from(document.querySelectorAll<HTMLElement>('.btn-menu.active .btn-menu-item'))
  .find((element) => element.textContent === 'Mention');
  expect(item).toBeDefined();
  item!.click();
}

test('a menu asked for later is the one that opens: the slower first one does not come up over it', async() => {
  const {clickAvatar, firstReady, mentionUser} = setup();
  await clickAvatar(FIRST_PEER_ID);
  expect(openBtnMenu).not.toHaveBeenCalled();
  await clickAvatar(SECOND_PEER_ID);
  expect(openBtnMenu).toHaveBeenCalledTimes(1);

  firstReady.resolve(true);
  await flushTimers();
  expect(openBtnMenu).toHaveBeenCalledTimes(1);

  clickMention();
  expect(mentionUser).toHaveBeenCalledTimes(1);
  expect(mentionUser).toHaveBeenCalledWith(SECOND_PEER_ID, false);
});

test('the menu of a message is about that message, whatever the one asked for before it was still waiting for', async() => {
  const {menu, clickMessage, firstReady} = setup();
  menu.init = async(): Promise<void> => {};
  await clickMessage(10);
  await clickMessage(11);
  expect(menu.message.mid).toBe(11);

  firstReady.resolve([10]);
  await flushTimers();
  expect(menu.mid).toBe(11);
  expect(menu.message.mid).toBe(11);
});

test.each(['goToOtherPeer', 'openChatOnTop'] as const)('a menu not ready yet does not open over another chat (%s)', async(leave) => {
  const harness = setup();
  await harness.clickAvatar(FIRST_PEER_ID);
  harness[leave]();
  harness.firstReady.resolve(true);
  await flushTimers();
  expect(openBtnMenu).not.toHaveBeenCalled();
});

test('a menu that took long opens when the person stayed', async() => {
  const {clickAvatar, firstReady} = setup();
  await clickAvatar(FIRST_PEER_ID);
  firstReady.resolve(true);
  await flushTimers();
  expect(openBtnMenu).toHaveBeenCalledTimes(1);
});
