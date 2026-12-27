// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';

const mocks = vi.hoisted(() => ({
  showPeerPopup: vi.fn(),
  managers: {} as any,
  now: 0
}));

vi.mock('@components/popups/peer', () => ({
  default: mocks.showPeerPopup,
  wrapPopupDescription: (key: string) => key
}));
vi.mock('@components/popups/indexTsx', () => ({addCancelButton: (buttons: unknown[]) => buttons}));
vi.mock('@components/popups/deleteMegagroupMessages', () => ({default: vi.fn()}));
vi.mock('@components/popups/deleteMegagroupMessagesActions', () => ({isGroupOwnAuthor: async() => false}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: () => mocks.managers}));
vi.mock('@lib/rootScope', () => ({default: {myId: 1, managers: {}, addEventListener: () => {}, dispatchEvent: () => {}}}));
// * the server's clock is an hour ahead: a saved message's date is on the device's
vi.mock('@stores/serverTime', () => ({getServerTime: () => mocks.now + 3600}));
vi.mock('@helpers/tsNow', () => ({default: (seconds?: boolean) => seconds ? mocks.now : mocks.now * 1000}));

import {AppMessagesManager} from '@appManagers/appMessagesManager';
import showDeleteMessagesPopup from '@components/popups/deleteMessages';
import {ChatType} from '@components/chat/chatType';
import {setAppStateSilent} from '@stores/appState';

const CHANNEL = (5 as ChatId).toPeerId(true);
const PUBLISHED = 1_000_000;
const DAY = 86400;

type Paid = 'stars' | 'ton' | undefined;
const post = (mid: number, paid?: Paid) => ({
  _: 'message',
  mid,
  id: mid,
  peerId: CHANNEL,
  fromId: CHANNEL,
  peer_id: {_: 'peerChannel', channel_id: 5},
  date: PUBLISHED,
  message: 'text',
  pFlags: {post: true, ...(paid && {[`paid_suggested_post_${paid}`]: true})}
}) as any as Message.message;

describe('a post published for money', () => {
  test.each(['stars', 'ton'] as const)('is not edited (%s), though the same post unpaid is', async(paid) => {
    const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
      appPeersManager: {peerId: 1, isBroadcast: () => true, isMonoforum: () => false},
      appUsersManager: {isBot: () => false, getSelf: () => ({id: 1})},
      appChatsManager: {hasRights: () => true},
      getMessagePeer: () => CHANNEL,
      timeManager: {getServerTime: () => PUBLISHED},
      pendingEditingMessages: new Map(),
      apiManager: {getConfig: async() => ({edit_time_limit: DAY})}
    });

    expect(await manager.canEditMessage(post(1))).toBe(true);
    expect(await manager.canEditMessage(post(1, paid))).toBe(false);
  });

  test('is not sent ahead of its time from a selection', () => {
    const messages = new Map([[1, post(1)], [2, post(2, 'stars')]]);
    const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
      getMessagesStorage: () => messages,
      getMessageFromStorage: (_: unknown, mid: number) => messages.get(mid),
      canForward: () => true,
      canDeleteMessage: () => true
    });

    expect(manager.cantForwardDeleteMids(`${CHANNEL}_scheduled`, [1]).cantSend).toBe(false);
    expect(manager.cantForwardDeleteMids(`${CHANNEL}_scheduled`, [1, 2]).cantSend).toBe(true);
  });
});

describe('deleting a post published for money', () => {
  async function ask(messages: Message.message[], type = ChatType.Chat, appConfig = {}) {
    const get = async(_: PeerId, mid: number) => messages.find((message) => message.mid === mid);
    mocks.managers = {
      appPeersManager: {isBot: async() => false, isMegagroup: async() => false},
      appChatsManager: {getChat: async() => ({_: 'channel', id: 5, pFlags: {creator: true, broadcast: true}})},
      appMessagesManager: {getMessageByPeer: get, getScheduledMessageByPeer: get}
    };
    setAppStateSilent('appConfig', appConfig as any);
    mocks.showPeerPopup.mockClear();
    await showDeleteMessagesPopup(CHANNEL, messages.map(({mid}) => mid!), type);
    const options = mocks.showPeerPopup.mock.calls[0][1];
    return [options.titleLangKey, options.buttons[0].langKey];
  }

  const STARS = ['SuggestedPosts.DeletePaid.TitleStars', 'SuggestedPosts.DeletePaid.Confirm'];
  const TON = ['SuggestedPosts.DeletePaid.TitleTON', 'SuggestedPosts.DeletePaid.Confirm'];
  const PLAIN = ['DeleteSingleMessagesTitle', 'Delete'];

  test('warns that the payment is lost until the post has been up for a day', async() => {
    mocks.now = PUBLISHED + DAY - 1;
    expect(await ask([post(1, 'stars')])).toEqual(STARS);
    expect(await ask([post(1, 'ton')])).toEqual(TON);
    expect(await ask([post(1)])).toEqual(PLAIN);

    mocks.now = PUBLISHED + DAY + 1;
    expect(await ask([post(1, 'stars')])).toEqual(PLAIN);
  });

  test('takes the term from the server', async() => {
    mocks.now = PUBLISHED + 3601;
    expect(await ask([post(1, 'stars')], ChatType.Chat, {stars_suggested_post_age_min: 3600})).toEqual(PLAIN);
  });

  test('warns before the post is out too, and of either payment among several posts, whose own question stays', async() => {
    mocks.now = PUBLISHED - 100;
    expect(await ask([post(1, 'stars')], ChatType.Scheduled)).toEqual(STARS);
    expect(await ask([post(1), post(2, 'stars'), post(3, 'ton')])).toEqual(['DeleteMessagesTitle', 'SuggestedPosts.DeletePaid.Confirm']);
    expect(mocks.showPeerPopup.mock.calls[0][1]).toMatchObject({
      descriptionLangKey: 'AreYouSureDeleteFewMessages',
      content: ['SuggestedPosts.DeletePaid.TextStars', 'SuggestedPosts.DeletePaid.TextTON']
    });
  });
});
