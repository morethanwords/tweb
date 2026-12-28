import {createDifferenceManager} from '@/tests/helpers/updatesManager';
import {Update} from '@layer';

const channelId = 50 as ChatId;
const message = {_: 'message', id: 11, pFlags: {}, date: 2, message: 'new'};
const common: any = {users: [], chats: [], topics: []};
const messageId: Update.updateMessageID = {_: 'updateMessageID', id: 11, random_id: '77'};

function setup(answer: any) {
  const applied: string[] = [];
  const manager = createDifferenceManager(
    () => Promise.resolve(answer),
    {getDialogOnly: (): undefined => undefined},
    (event: string) => applied.push(event)
  );
  return {manager, applied};
}

// * `still_unread_count` already includes the new messages, and a pin of one of them needs it to be there
describe('what a difference brings is applied in order: ids of sent messages, new messages, the rest', () => {
  test('of the account', async() => {
    const {manager, applied} = setup({
      _: 'updates.difference',
      ...common,
      new_messages: [{...message, peer_id: {_: 'peerUser', user_id: 5}}],
      new_encrypted_messages: [],
      other_updates: [
        {_: 'updateReadHistoryInbox', pFlags: {}, peer: {_: 'peerUser', user_id: 5}, max_id: 9, still_unread_count: 1, pts: 11, pts_count: 1},
        messageId
      ],
      state: {_: 'updates.state', pts: 12, qts: 0, date: 2, seq: 1, unread_count: 0}
    });

    await manager.getDifference();

    expect(applied).toEqual(['updateMessageID', 'updateNewMessage', 'updateReadHistoryInbox']);
  });

  test('of a channel', async() => {
    const {manager, applied} = setup({
      _: 'updates.channelDifference',
      ...common,
      pFlags: {final: true},
      pts: 12,
      new_messages: [{...message, peer_id: {_: 'peerChannel', channel_id: channelId}}],
      other_updates: [
        {_: 'updatePinnedChannelMessages', pFlags: {pinned: true}, channel_id: channelId, messages: [11], pts: 12, pts_count: 1},
        messageId
      ]
    });
    manager.addChannelState(channelId, 10);

    await manager.getChannelDifference(channelId);

    expect(applied).toEqual(['updateMessageID', 'updateNewChannelMessage', 'updatePinnedChannelMessages']);
  });
});
