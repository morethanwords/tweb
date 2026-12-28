import noop from '@helpers/noop';
import createUpdatesManager from '@/tests/helpers/updatesManager';
import {Update, Updates} from '@layer';

const channelId = 50 as ChatId;

function setup() {
  const {manager, saved} = createUpdatesManager();
  manager.updatesState.syncLoading = new Promise(noop);
  manager.addChannelState(channelId, 10);

  return {manager, saved};
}

const sentToChannel: Updates.updates = {
  _: 'updates',
  users: [],
  chats: [],
  date: 2,
  seq: 0,
  updates: [{
    _: 'updateMessageID',
    id: 11,
    random_id: '77'
  }, {
    _: 'updateNewChannelMessage',
    message: {
      _: 'message',
      id: 11,
      peer_id: {_: 'peerChannel', channel_id: channelId},
      pFlags: {out: true},
      date: 2,
      message: 'sent'
    },
    pts: 11,
    pts_count: 1
  }]
};

describe('a message sent while the account catches up', () => {
  test('keeps the id of the message it sent', () => {
    const {manager, saved} = setup();

    manager.processUpdateMessage(sentToChannel);

    expect(saved.map((update) => update._)).toEqual(['updateMessageID', 'updateNewChannelMessage']);
  });

  test('the messages of a call come and go meanwhile', () => {
    const {manager, saved} = setup();
    const call = {_: 'inputGroupCall' as const, id: '100', access_hash: '1'};
    const updates: Update[] = [
      {_: 'updateGroupCallMessage', call, message: {
        _: 'groupCallMessage',
        pFlags: {},
        id: 1,
        from_id: {_: 'peerUser', user_id: 5},
        date: 2,
        message: {_: 'textWithEntities', text: 'hi', entities: []}
      }},
      {_: 'updateGroupCallEncryptedMessage', call, from_id: {_: 'peerUser', user_id: 5}, encrypted_message: new Uint8Array()},
      {_: 'updateDeleteGroupCallMessages', call, messages: [1]}
    ];

    updates.forEach((update) => manager.processUpdateMessage({_: 'updateShort', date: 2, update} as Updates.updateShort));

    expect(saved).toEqual(updates);
  });

  test('other updates of the account still wait for the difference', () => {
    const {manager, saved} = setup();

    manager.processUpdateMessage({
      _: 'updateShort',
      date: 2,
      update: {_: 'updateDialogUnreadMark', pFlags: {}, peer: {_: 'dialogPeer', peer: {_: 'peerUser', user_id: 5}}}
    } as Updates.updateShort);

    expect(saved).toEqual([]);
  });
});
