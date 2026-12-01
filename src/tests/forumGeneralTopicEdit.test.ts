import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {GENERAL_TOPIC_ID} from '@appManagers/constants';
import lastItem from '@helpers/array/lastItem';
import {makeUpdates} from '@/tests/helpers/messageSending';
import {makeChannelIds} from '@/tests/helpers/channelIds';

// The General topic of a forum has no icon of its own: renamed, it goes to the server without one, as every official
// client sends it (tdesktop EditForumTopicBox, iOS editForumChannelTopic). An icon of 0 would still be an icon to set.

const {peerId, mid} = makeChannelIds(1000 as ChatId);

function setup() {
  const manager = new AppMessagesManager();
  const invokeApi = vi.fn((_method: string, _params: any) => Promise.resolve(makeUpdates()));
  Object.assign(manager as any, {
    apiManager: {invokeApi},
    apiUpdatesManager: {processUpdateMessage: vi.fn()},
    appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: 1000, access_hash: '0'})}
  });

  return {manager, sent: () => lastItem(invokeApi.mock.calls)[1]};
}

describe('forum: editing a topic', () => {
  test('the General topic is renamed without an icon', async() => {
    const {manager, sent} = setup();

    await manager.editForumTopic({peerId, topicId: GENERAL_TOPIC_ID, title: 'Lobby', iconEmojiId: 0});

    expect(sent()).toMatchObject({topic_id: 1, title: 'Lobby'});
    expect(sent()).toHaveProperty('icon_emoji_id', undefined);
  });

  test.each([
    ['none (0)', 0],
    ['an emoji', '123' as DocId]
  ])('another topic keeps the icon it is given: %s', async(_, iconEmojiId) => {
    const {manager, sent} = setup();

    await manager.editForumTopic({peerId, topicId: mid(5), title: 'News', iconEmojiId});
    expect(sent()).toMatchObject({topic_id: 5, icon_emoji_id: iconEmojiId});
  });
});
