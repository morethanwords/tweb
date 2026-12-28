// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {makeMessageContextMenuButtons} from '@/tests/helpers/messageContextMenu';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import {ChatType} from '@components/chat/chatType';
import ChatContextMenu from '@components/chat/contextMenu';
import {hotReloadGuard, registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {MEDIA_SPOILER_CLASS} from '@components/wrappers/mediaSpoilerClass';
import {setAppSettingsSilent} from '@stores/appSettings';
import {getMiddleware} from '@helpers/middleware';
import type {Message} from '@layer';

const deleteMessages = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/deleteMessages', () => ({default: deleteMessages}));

async function verifiedButtons(type: ChatType) {
  const message = {
    _: 'message',
    mid: 10,
    peerId: (1).toPeerId(),
    date: 0,
    message: 'pinned text',
    pFlags: {out: true, pinned: true}
  } as any as Message.message;

  const byText = makeMessageContextMenuButtons(message, {
    chat: {type},
    isTextSelected: true,
    isTextFromMultipleMessagesSelected: false,
    managers: {appMessagesManager: {canEditMessage: async() => true}}
  });
  return {
    reply: !!await byText.get('Reply')!.verify(),
    edit: !!await byText.get('Edit')!.verify()
  };
}

test('the main chat offers to reply to and edit a message', async() => {
  expect(await verifiedButtons(ChatType.Chat)).toEqual({reply: true, edit: true});
});

test('the pinned messages offer neither a reply nor an edit: their section writes nothing', async() => {
  expect(await verifiedButtons(ChatType.Pinned)).toEqual({reply: false, edit: false});
});

test('covered 18+ media is not offered for Download with the same message among the chat\'s search results', async() => {
  const message = {_: 'message', mid: 10, peerId: (1).toPeerId(), pFlags: {}, media: {_: 'messageMediaPhoto', photo: {_: 'photo'}}} as any as Message.message;
  const container = document.createElement('div');
  const target = document.createElement('div');
  target.className = MEDIA_SPOILER_CLASS;
  target.dataset.isSensitive = 'true';
  const bubbles = document.createElement('div');
  const bubble = makeMessageBubble(message.peerId!, message.mid!);
  bubble.append(target);
  bubbles.append(bubble);
  // the top bar with the results comes before the messages, and a result has the message's ids too
  container.append(makeMessageBubble(message.peerId!, message.mid!), bubbles);

  const byText = makeMessageContextMenuButtons(message, {chat: {container, bubbles: {container: bubbles}}, target});
  const canDownload = () => byText.get('MediaViewer.Context.Download')!.verify();
  expect(await canDownload()).toBe(false);
  delete target.dataset.isSensitive;
  expect(await canDownload()).toBe(true);
});

describe('the menu opened on the second item of an album, the first one of which has the caption', () => {
  const CHANNEL_ID = (5 as ChatId).toPeerId(true);
  const FIRST = 10, SECOND = 11, ALBUM = [FIRST, SECOND];

  async function openMenu(type: ChatType) {
    const messages = ALBUM.map((mid) => ({
      _: 'message',
      mid,
      peerId: CHANNEL_ID,
      date: mid,
      message: mid === FIRST ? 'caption' : '',
      grouped_id: '1',
      pFlags: {pinned: mid === SECOND || undefined}
    } as any as Message.message));
    // the bubble of a whole album has the mid of its first item, pressed here past the items
    const bubble = makeMessageBubble(CHANNEL_ID, type === ChatType.Pinned ? SECOND : FIRST);
    document.body.replaceChildren(bubble);

    const menu = new ChatContextMenu({
      type,
      peerId: CHANNEL_ID,
      appConfig: {},
      selection: {isSelecting: false, canSelectBubble: () => true, isMidSelected: () => false},
      bubbles: {contexts: new Map(), feedActions: {}},
      getMessageByPeer: (_: PeerId, mid: number) => messages.find((message) => message.mid === mid),
      getMidsByMid: async() => ALBUM,
      getScreenMiddleware: () => getMiddleware().get(),
      sendReaction: vi.fn()
    } as any, {
      appMessagesManager: {getMessagesByGroupedId: async() => messages, canForward: async() => true},
      appPeersManager: {getPeerUsername: async() => 'channel', isChannel: async() => true}
    } as any) as any;
    menu.init = vi.fn();
    menu.onContextMenu({target: bubble});
    await vi.waitFor(() => expect(menu.init).toHaveBeenCalled());
    return menu;
  }

  test.each([
    [ChatType.Pinned, 'the item, shown there on its own', {
      mid: SECOND, isPinned: true, text: undefined, link: 'https://t.me/channel/11?single', mids: [SECOND]
    }],
    [ChatType.Chat, 'the album', {
      mid: FIRST, isPinned: false, text: 'caption', link: 'https://t.me/channel/10', mids: [FIRST, SECOND]
    }]
  ])('%s: is of %s', async(type, _, expected) => {
    const forward = vi.fn();
    setAppSettingsSilent({translations: {showInMenu: false}} as any);
    registerHotReloadGuard({...hotReloadGuard, showForwardPopup: forward} as any);
    const menu = await openMenu(type);
    await menu.onForwardClick();
    await menu.onDeleteClick();

    expect({
      mid: menu.message.mid,
      isPinned: !!menu.message.pFlags.pinned,
      text: menu.selectedMessagesText?.text,
      link: menu.linkToMessage.url,
      mids: forward.mock.lastCall![0][CHANNEL_ID]
    }).toEqual(expected);
    expect(deleteMessages).toHaveBeenLastCalledWith(CHANNEL_ID, expected.mids, type);
  });

  test('a tag shown under the item is the album\'s, and is removed from the message that has it', async() => {
    const menu = await openMenu(ChatType.Pinned);
    const reaction = {_: 'reactionEmoji', emoticon: '👍'};
    Object.assign(menu, {isTag: true, reactionElement: {findTitle: () => '', reactionCount: {reaction}}});
    menu.setButtons();
    menu.buttons.find((button: {text: string}) => button.text === 'SavedTagRemoveTag').onClick();
    expect(menu.chat.sendReaction).toHaveBeenCalledWith({message: expect.objectContaining({mid: FIRST}), reaction});
  });
});
