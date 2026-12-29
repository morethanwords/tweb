import type {MediaSearchContext} from '@components/appMediaPlaybackController';
import type {Message} from '@layer';
import '@helpers/peerIdPolyfill';

vi.mock('@lib/rootScope', () => ({
  default: {addEventListener: () => {}, removeEventListener: () => {}}
}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: {isForum: (peerId: PeerId) => peerId === -1, isBotforum: () => false}
}));

import SearchListLoader from '@helpers/searchListLoader';
import outputPeer from '@/tests/helpers/outputPeer';

const FORUM = -1 as PeerId;
const DIRECT_MESSAGES = -2 as PeerId;
const TOPIC = 10;
const PERSON = 77 as PeerId;

const inTopic = (topicId: number) => ({
  reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: topicId}
}) as Partial<Message.message>;
const withPerson = (userId: PeerId) => ({
  saved_peer_id: outputPeer(userId)
}) as Partial<Message.message>;

async function receive(context: Partial<MediaSearchContext> & {peerId: PeerId}, messages: Partial<Message.message>[]) {
  const {peerId} = context;
  const stored = new Map(messages.map((message, idx) => {
    const mid = 101 + idx;
    return [mid, {_: 'message', pFlags: {}, mid, peerId, ...message} as Message.message];
  }));
  const loader = new SearchListLoader<{mid: number, peerId: PeerId}>({
    managers: {
      appMessagesManager: {
        filterMessagesByInputFilterFromStorage: async(_filter: string, mids: number[]) => mids.map((mid) => stored.get(mid))
      }
    } as any,
    processItem: (item) => ({mid: item.mid!, peerId: item.peerId!})
  });
  loader.setSearchContext({inputFilter: {_: 'inputMessagesFilterPhotoVideo'}, ...context});
  loader.current = {mid: 100, peerId};
  // everything there was has been read: what comes now goes to the end of the list
  (loader as any).loadedAllUp = true;

  for(const message of stored.values()) {
    await (loader as any).onHistoryMultiappend(message);
  }

  return [...loader.previous, ...loader.next].map(({mid}) => mid).sort((a, b) => a - b);
}

describe('new media joins the list being viewed or played', () => {
  test('of its own topic only', async() => {
    expect(await receive({peerId: FORUM, threadId: TOPIC}, [inTopic(TOPIC), inTopic(20), {}])).toEqual([101]);
  });

  test('of its own conversation of the channel\'s direct messages only', async() => {
    expect(await receive({peerId: DIRECT_MESSAGES, monoforumThreadId: PERSON}, [withPerson(PERSON), withPerson(78 as PeerId)])).toEqual([101]);
  });

  test('of the whole chat, whatever the topic', async() => {
    expect(await receive({peerId: FORUM}, [inTopic(TOPIC), inTopic(20), {}])).toEqual([101, 102, 103]);
  });
});
