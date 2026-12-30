import '@helpers/peerIdPolyfill';
import {describe, expect, it, vi} from 'vitest';
import {WIDGET_MESSAGE_KINDS} from 'widget-sandbox/shared/sdk-policy';
import type {Message, MessageMedia, Peer} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {ChatType, isHistoryMessage} from '@components/chat/chatType';
import {getWidgetContext} from '@lib/widgetSandbox/messageWidget';
import {makeWidgetMedia} from '@/tests/helpers/widgetFixtures';

const myId = vi.hoisted(() => 5_000_000_123);
const bot: Peer.peerUser = {_: 'peerUser', user_id: 17};
const chats = {
  21: {_: 'chat', pFlags: {}},
  22: {_: 'channel', pFlags: {megagroup: true}},
  23: {_: 'channel', pFlags: {broadcast: true}}
};

vi.mock('@components/toast', async() => (await import('@/tests/mocks/toast')).createToastMock());
vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: vi.fn()}));
vi.mock('@lib/rootScope', () => ({default: {myId}}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    getUser: (id: UserId) => id === myId ? {_: 'user', id: String(id), first_name: 'Nina', pFlags: {self: true}} : undefined,
    getChat: (id: keyof typeof chats) => chats[id]
  }
}));

function contextFor(peer: Peer, pFlags: MessageMedia.messageMediaWidget['pFlags'], type = ChatType.Chat) {
  const media = makeWidgetMedia({pFlags});
  const message: Message.message = {
    _: 'message',
    id: 7,
    date: 1,
    message: '',
    pFlags: {},
    peer_id: peer,
    peerId: getPeerId(peer),
    from_id: bot,
    fromId: getPeerId(bot),
    media
  };
  return getWidgetContext(message, media, isHistoryMessage(type, message));
}

describe('the context a message passes to the widget host', () => {
  it.each([
    {kind: 'no-queries', pFlags: {}},
    {kind: 'private', pFlags: {can_query: true, background_query: true}},
    {kind: 'copy', pFlags: {is_copy: true}},
    {kind: 'live-copy', pFlags: {is_copy: true, can_query: true}}
  ] as const)('discloses the viewer only with query permission ($kind)', ({kind, pFlags}) => {
    const context = contextFor(bot, pFlags);
    const {isCopy, canQuery, backgroundQuery, chatType} = WIDGET_MESSAGE_KINDS[kind];
    expect(context).toMatchObject({isCopy, canQuery, backgroundQuery});
    // The host hides the chat type on forwarded copies.
    if(!isCopy) expect(context.chatType).toBe(chatType);
    if(canQuery) expect(context.viewer).toMatchObject({id: myId, firstName: 'Nina'});
    else expect(context.viewer ?? null).toBeNull();
  });

  it('withholds both query permissions and the viewer until the message is sent', () => {
    const context = contextFor(bot, {can_query: true, background_query: true}, ChatType.Scheduled);
    expect(context).toMatchObject({canQuery: false, backgroundQuery: false});
    expect(context.viewer ?? null).toBeNull();
  });

  it.each([
    {peer: {_: 'peerChat', chat_id: 21}, chatType: 'group'},
    {peer: {_: 'peerChannel', channel_id: 22}, chatType: 'supergroup'},
    {peer: {_: 'peerChannel', channel_id: 23}, chatType: 'channel'}
  ] as const)('identifies the reader and the $chatType for queries on tap', ({peer, chatType}) => {
    expect(contextFor(peer, {can_query: true})).toMatchObject({
      chatType, canQuery: true, backgroundQuery: false, viewer: {id: myId}
    });
  });
});
