import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';

const ME = (1 as UserId).toPeerId(false);
const CHANNEL = (900 as ChatId).toPeerId(true);
const OTHER_CHANNEL = (901 as ChatId).toPeerId(true);

const authorOf = (sendAsPeerId?: PeerId) => {
  const peer = {_: 'peerUser', user_id: 1};
  const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
    timeManager: {getServerTime: () => 1},
    appUsersManager: {getSelf: () => ({first_name: 'Alice', last_name: 'Smith'})},
    appPeersManager: {
      peerId: ME,
      isBroadcast: () => true,
      isForum: () => false,
      isBotforum: () => false,
      isMonoforum: () => false,
      getOutputPeer: () => peer,
      getPeer: (peerId: PeerId) => ({
        _: 'channel',
        title: peerId === CHANNEL ? 'News' : 'Other channel',
        pFlags: {broadcast: true, signatures: true}
      })
    },
    generateFromId: () => peer,
    generateTempMessageId: () => 1,
    generateFlags: () => ({}),
    generateReplyHeader: (): undefined => undefined,
    generateReplies: (): undefined => undefined
  }) as AppMessagesManager;

  return manager.generateOutgoingMessage(CHANNEL, {sendAsPeerId} as any).post_author;
};

test.each([
  ['the channel itself: nobody', CHANNEL, undefined],
  ['the admin', ME, 'Alice Smith'],
  ['nobody chosen: the admin', undefined, 'Alice Smith'],
  ['another channel', OTHER_CHANNEL, 'Other channel']
])('a post being sent to a channel with signatures is signed by who it goes out as - %s', (_, sendAsPeerId, author) => {
  expect(authorOf(sendAsPeerId)).toBe(author);
});
