import {makeChannelIds} from '@/tests/helpers/channelIds';
import {makeDocument, makeDocumentSendingManager} from '@/tests/helpers/documentSending';
import outputPeer from '@/tests/helpers/outputPeer';

const {peerId} = makeChannelIds();
const correspondentPeerId = (42 as UserId).toPeerId(false);

async function sendAlbum(replyToMonoforumPeerId?: PeerId) {
  const {manager, optimisticMessages, sent} = makeDocumentSendingManager();
  vi.mocked(manager.generateOutgoingMessage).mockRestore();
  Object.assign((manager as any).appPeersManager, {
    peerId: (1 as UserId).toPeerId(false),
    isBroadcast: () => false,
    isForum: () => false,
    isBotforum: () => false,
    isMonoforum: () => true,
    canManageDirectMessages: () => true,
    getOutputPeer: outputPeer
  });
  Object.assign(manager as any, {
    appChatsManager: {getChat: () => ({_: 'channel', pFlags: {monoforum: true}})},
    timeManager: {getServerTime: () => 1}
  });
  let id = 0;
  vi.spyOn(manager, 'generateTempMessageId').mockImplementation(() => ++id);
  vi.spyOn(manager as any, 'generateFlags').mockReturnValue({});
  vi.spyOn(manager as any, 'generateReplies').mockReturnValue(undefined);

  await manager.sendGrouped({
    peerId,
    replyToMonoforumPeerId,
    sendFileDetails: [{file: makeDocument('1')}, {file: makeDocument('2')}]
  });

  expect(sent('messages.sendMultiMedia')).toHaveLength(1);
  return optimisticMessages.map(({saved_peer_id}) => saved_peer_id);
}

test('each file of an album sent in a channel\'s direct messages is shown in the chat of the person it goes to', async() => {
  const savedPeer = outputPeer(correspondentPeerId);
  expect(await sendAlbum(correspondentPeerId)).toEqual([savedPeer, savedPeer]);
});

test('an album sent to nobody\'s chat in particular belongs to none', async() => {
  expect(await sendAlbum()).toEqual([undefined, undefined]);
});
