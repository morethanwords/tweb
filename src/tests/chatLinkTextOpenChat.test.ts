/*
 * A link that carries a message to write (`t.me/<user>?text=`, `t.me/+<phone>?text=`, a business chat link `t.me/m/<slug>`
 * with its formatting) puts it into the chat's draft whether or not that chat is the one open, as tdesktop's
 * SetChatLinkDraft does. The input of a chat that opens takes it as it is built (`ChatInput.updateMessageInput`); the
 * input of the chat already open is not built again, so the text reaches it as a draft - written once, as the chat is
 * set, also when there is no message in it to land on and when a narrow window only brings it back into view.
 */

import '@/tests/mocks/chatInputIntegrationUi';

import {AppImManager} from '@lib/appImManager';
import {LEFT_COLUMN_ACTIVE_CLASSNAME} from '@lib/appColumns';
import mediaSizes, {ScreenSize} from '@helpers/mediaSizes';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';

const prototype = AppImManager.prototype as any;
const USER_PEER_ID = (42 as UserId).toPeerId(false);
const OTHER_USER_PEER_ID = (43 as UserId).toPeerId(false);
const ENTITIES = [{_: 'messageEntityBold', offset: 0, length: 5}];

function makeHost(openPeerId: PeerId, openThreadId?: number) {
  const chat = {
    peerId: openPeerId,
    threadId: openThreadId,
    type: ChatType.Chat,
    setPeer: vi.fn(async() => ({cached: false, promise: Promise.resolve()}))
  };

  return {
    managers: {appDraftsManager: {setDraft: vi.fn()}},
    chat,
    chats: [chat],
    isSamePeer: prototype.isSamePeer,
    // * no chat here moved to a supergroup
    getPeerMigratedTo: (): undefined => undefined,
    appChatBackground: {getReadyPromise: () => Promise.resolve()},
    selectTab: vi.fn(),
    chatsSelectTab: vi.fn(),
    spliceChats: vi.fn()
  };
}

afterEach(() => {
  document.body.classList.remove(LEFT_COLUMN_ACTIVE_CLASSNAME);
  vi.clearAllMocks();
});

describe('a link with a message to write', () => {
  test('puts it, with its formatting, into the draft of the chat that is already open', async() => {
    const host = makeHost(USER_PEER_ID);
    await prototype.setPeer.call(host, {peerId: USER_PEER_ID, type: ChatType.Chat, text: 'hello', entities: ENTITIES});

    expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledTimes(1);
    expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledWith(USER_PEER_ID, undefined, 'hello', ENTITIES);
  });

  test('puts it there too when the open chat is only brought back into view (a narrow window)', async() => {
    const host = makeHost(USER_PEER_ID);
    const {activeScreen} = mediaSizes;
    mediaSizes.activeScreen = ScreenSize.mobile;
    document.body.classList.add(LEFT_COLUMN_ACTIVE_CLASSNAME);
    try {
      await prototype.setPeer.call(host, {peerId: USER_PEER_ID, type: ChatType.Chat, text: 'hello'});
    } finally {
      mediaSizes.activeScreen = activeScreen;
    }

    expect(host.chat.setPeer).not.toHaveBeenCalled();
    expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledWith(USER_PEER_ID, undefined, 'hello', undefined);
  });

  test('puts it into the draft of the open topic, not of the chat it is in', async() => {
    const peerId = (77 as ChatId).toPeerId(true);
    const host = makeHost(peerId, 5);
    await prototype.setPeer.call(host, {peerId, threadId: 5, type: ChatType.Chat, text: 'hello'});

    expect(host.managers.appDraftsManager.setDraft).toHaveBeenCalledWith(peerId, 5, 'hello', undefined);
  });

  test('leaves a chat that opens to its input, which takes the text as it is built', async() => {
    const host = makeHost(OTHER_USER_PEER_ID);
    await prototype.setPeer.call(host, {peerId: USER_PEER_ID, type: ChatType.Chat, text: 'hello'});

    expect(host.chat.setPeer).toHaveBeenCalledWith(expect.objectContaining({peerId: USER_PEER_ID, text: 'hello'}));
    expect(host.managers.appDraftsManager.setDraft).not.toHaveBeenCalled();
  });

  test('writes nothing when the link has no text', async() => {
    const host = makeHost(USER_PEER_ID);
    await prototype.setPeer.call(host, {peerId: USER_PEER_ID, type: ChatType.Chat});

    expect(host.managers.appDraftsManager.setDraft).not.toHaveBeenCalled();
  });
});
