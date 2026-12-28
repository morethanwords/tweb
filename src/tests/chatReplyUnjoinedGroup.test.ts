// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import Chat from '@components/chat/chat';
import ChatInput from '@components/chat/input';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import type {Chat as MTChat, Message} from '@layer';

function setup({joined = false, threadId}: {joined?: boolean, threadId?: number} = {}) {
  const peerId = (-100).toPeerId();
  const peer = {
    _: 'channel',
    pFlags: {megagroup: true, ...(joined ? {} : {left: true})}
  } as MTChat.channel;

  const chat = Object.create(Chat.prototype) as Chat;
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat,
    getChatInputReplyToFromMessage: (message: Message.message) => ({replyToMsgId: message.mid}),
    createReplyPicker: vi.fn(),
    initMessageReply: vi.fn()
  }) as ChatInput;
  Object.assign(chat, {
    peer,
    peerId,
    threadId,
    type: ChatType.Chat,
    isForum: false,
    isMonoforum: false,
    input,
    canSend: async() => true
  });

  const message = {_: 'message', mid: 10, peerId, date: 0, message: 'text', pFlags: {}} as any as Message.message;
  const menu = Object.assign(new ChatContextMenu(chat, {} as any), {peerId, message}) as any;
  return {menu, input, peerId, message};
}

test('a reply in a group the user has not joined is offered to another chat, not put above "Join"', async() => {
  const {menu, input, peerId} = setup();
  await menu.onReplyClick();
  expect(input.initMessageReply).not.toHaveBeenCalled();
  expect(input.createReplyPicker).toHaveBeenCalledWith({replyToMsgId: 10, replyToPeerId: peerId});
});

test('a quote in a group the user has not joined is offered to another chat too', async() => {
  const {menu, input, peerId, message} = setup();
  await menu.replyWithQuote(message, {text: 'te', offset: 0});
  expect(input.initMessageReply).not.toHaveBeenCalled();
  expect(input.createReplyPicker).toHaveBeenCalledWith(expect.objectContaining({replyToPeerId: peerId}));
});

test.each([
  ['after joining, the reply is typed right in the group', {joined: true}],
  ['a channel post\'s comments take the reply in place without joining', {threadId: 5}]
])('%s', async(_, options) => {
  const {menu, input} = setup(options);
  await menu.onReplyClick();
  expect(input.createReplyPicker).not.toHaveBeenCalled();
  expect(input.initMessageReply).toHaveBeenCalledWith({replyToMsgId: 10});
});

test.each([
  ['closed', false],
  ['open', true]
])('a reply to a message of a topic that is %s, in the forum shown as messages, is typed here: %s', async(_, canSend) => {
  const {menu, input, peerId, message} = setup({joined: true});
  message.reply_to = {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: 7, reply_to_top_id: 7};
  const canSendToPeer = vi.fn(async(_peerId: PeerId, threadId?: number) => threadId !== 7 || canSend);
  Object.assign(input.chat, {isAllMessagesForum: true, managers: {appMessagesManager: {canSendToPeer}}});
  await menu.onReplyClick();
  expect(vi.mocked(input.initMessageReply).mock.calls).toHaveLength(canSend ? 1 : 0);
  if(canSend) expect(input.createReplyPicker).not.toHaveBeenCalled();
  else expect(input.createReplyPicker).toHaveBeenCalledWith({replyToMsgId: 10, replyToPeerId: peerId});
});
