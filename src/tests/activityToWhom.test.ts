import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {setEnvironment} from '@environment/utils';
import {makeDocumentMakingManager} from '@/tests/helpers/messageSending';
import type {Chat, Peer, SendMessageAction} from '@layer';

const ME = (1 as UserId).toPeerId(false), FRIEND = (2 as UserId).toPeerId(false), BOT = (3 as UserId).toPeerId(false), SUPPORT = (4 as UserId).toPeerId(false);
const CHAT = (5 as ChatId).toPeerId(true);

async function tell(peerId: PeerId, options: {chat?: object, sendAs?: Peer, action?: SendMessageAction['_']} = {}) {
  const chat = {_: 'channel', id: 5, pFlags: {megagroup: true}, ...options.chat} as Chat.channel;
  const invokeApi = vi.fn(async() => true);
  const manager = Object.assign(new AppMessagesManager(), {
    apiManager: {invokeApi},
    appPeersManager: {
      peerId: ME,
      isForum: () => false,
      isBotforum: () => false,
      isMonoforum: () => false,
      isBroadcast: () => !chat.pFlags.megagroup,
      getPeer: (peerId: PeerId) => peerId.isUser() ? {_: 'user', pFlags: {bot: peerId !== FRIEND, support: peerId === SUPPORT}} : chat,
      getPeerId,
      getInputPeerById: () => ({_: 'inputPeerEmpty'})
    },
    appProfileManager: {getCachedFullChat: () => ({_: 'channelFull', default_send_as: options.sendAs})}
  } as any);
  vi.spyOn(manager, 'canSendToPeer').mockResolvedValue(true);
  await manager.setTyping(peerId, {_: options.action ?? 'sendMessageRecordAudioAction'} as SendMessageAction, true);
  return invokeApi.mock.calls.length === 1;
}

describe('who is told of what goes on in the composer', () => {
  test('a person and a group', async() => {
    expect(await tell(FRIEND)).toBe(true);
    expect(await tell(CHAT)).toBe(true);
    expect(await tell(CHAT, {sendAs: {_: 'peerUser', user_id: 1}})).toBe(true);
  });

  test('not a channel', async() => {
    expect(await tell(CHAT, {chat: {pFlags: {broadcast: true}}})).toBe(false);
  });

  test('not a bot, which still hears that its answer is stopped', async() => {
    expect(await tell(BOT)).toBe(false);
    expect(await tell(BOT, {action: 'sendMessageStopDraftAction'})).toBe(true);
  });

  test('the support, though it is a bot (as tdesktop and TDLib)', async() => {
    expect(await tell(SUPPORT)).toBe(true);
  });

  test('not the group one is an anonymous admin of, or writes to under the name of a channel', async() => {
    const anonymous = {admin_rights: {pFlags: {anonymous: true}}};
    expect(await tell(CHAT, {chat: anonymous})).toBe(false);
    expect(await tell(CHAT, {sendAs: {_: 'peerChannel', channel_id: 9}})).toBe(false);
    // * an anonymous admin who chose to write as themselves is seen anyway
    expect(await tell(CHAT, {chat: anonymous, sendAs: {_: 'peerUser', user_id: 1}})).toBe(true);
  });
});

test.each([
  [true, 'sendMessageUploadRoundAction'],
  [false, 'sendMessageUploadVideoAction']
])('a video on its way is told of as what it is: round (%s)', (isRoundMessage, action) => {
  const manager = makeDocumentMakingManager({thumbsStorage: {setCacheContextBlob: () => {}}});
  setEnvironment({IMAGE_MIME_TYPES_SUPPORTED: new Set(), VIDEO_MIME_TYPES_SUPPORTED: new Set(['video/mp4'])} as any);
  expect(manager.makeDocumentAndMetaForSendingFile({
    file: new Blob(['video'], {type: 'video/mp4'}),
    isDocument: false,
    isMedia: true,
    isRoundMessage,
    mediaTempId: 1,
    entities: []
  }).actionName).toBe(action);
});
