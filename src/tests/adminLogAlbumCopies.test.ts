import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {Message} from '@layer';

/**
 * Recent Actions (the admin log) shows copies of a channel's messages: an old version of an edited one, a deleted one.
 * A copy is of no album, as in tdesktop (PrepareLogMessage drops grouped_id): albums are kept by their id across every
 * store, so a copy taken into one would stand in the chat's album for the message it copies - the old caption, a file
 * deleted from it.
 */

const CHANNEL_ID = 77 as ChatId;
const peerId = CHANNEL_ID.toPeerId(true);
const GROUPED_ID = '5000';

const message = (mid: number, text: string) => ({
  _: 'message',
  id: mid,
  peer_id: {_: 'peerChannel', channel_id: CHANNEL_ID},
  pFlags: {},
  date: 0,
  message: text,
  grouped_id: GROUPED_ID
}) as Message.message;

function setup() {
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);
  const manager = new AppMessagesManager();
  Object.assign(manager as any, {
    groupedMessagesStorage: {},
    logsMessagesStorage: {},
    messagesStorageByPeerId: {},
    missingMessages: new Set(),
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    appPeersManager: {peerId: (99 as UserId).toPeerId(false), getPeerId: () => peerId, registerMessagePeers: () => {}},
    appChatsManager: {isBroadcast: () => true},
    timeManager: {getServerTimeOffset: () => 0},
    deletedMessages: new Set()
  });
  for(const method of ['setMessageUnreadByDialog', 'saveMessageMedia', 'reportMessageDelivery', 'migrateChecks'] as const) {
    vi.spyOn(manager as any, method).mockImplementation(() => false);
  }

  // * the chat's album: two files, the second one's caption edited since
  manager.saveMessages([message(10, ''), message(11, 'new caption')], {storage: manager.getHistoryMessagesStorage(peerId)});

  return manager;
}

describe('a copy of the admin log', () => {
  it('leaves the chat\'s album as it is: an old version of a file of it does not stand in for the file', () => {
    const manager = setup();
    const albumBefore = manager.getMessagesByGroupedId(GROUPED_ID);
    expect(albumBefore.map((item) => item.message)).toEqual(['', 'new caption']);

    const old = manager.saveLogsMessage(peerId, message(11, 'old caption')) as Message.message;

    expect(manager.getMessagesByGroupedId(GROUPED_ID)).toEqual(albumBefore);
    expect(manager.getGroupedText(GROUPED_ID)?.message).toBe('new caption');
    // * the copy itself is where the log reads it from, alone
    expect(manager.getMessageFromStorage(manager.getLogsMessagesStorage(peerId), 11)).toBe(old);
    expect(old.grouped_id).toBeUndefined();
  });

  it('does not bring a file deleted from the album back into it', () => {
    const manager = setup();

    manager.saveLogsMessage(peerId, message(12, ''));

    expect(manager.getMidsByGroupedId(GROUPED_ID)).toEqual([10, 11]);
  });
});
