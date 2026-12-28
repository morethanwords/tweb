import {AppMessagesManager, HistoryStorage} from '@appManagers/appMessagesManager';
import {Message, ReplyMarkup} from '@layer';
import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {makeBotMessage} from '@/tests/helpers/botMessage';
import makeChannelHistoryManager from '@/tests/helpers/channelHistoryManager';
import {makeChannelIds} from '@/tests/helpers/channelIds';

const PEER_ID = 10 as PeerId;
const BOT_ID = 100 as UserId;

function makeManager() {
  const manager = new AppMessagesManager() as any;
  Object.assign(manager, {
    appPeersManager: {
      getPeerId: (peer: any) => peer?._ === 'peerUser' ?
        (+peer.user_id as UserId).toPeerId(false) :
        PEER_ID
    },
    appUsersManager: {isBot: () => true}
  });

  return manager;
}

function makeStorage(): HistoryStorage {
  return {} as HistoryStorage;
}

function makeMessage(mid: number, reply_markup: ReplyMarkup): Message.message {
  return makeBotMessage(mid, PEER_ID, BOT_ID, reply_markup);
}

const keyboard = (): ReplyMarkup => ({_: 'replyKeyboardMarkup', pFlags: {}, rows: []});

describe('the keyboard of a bot that is no longer in the group', () => {
  const gone = (mid: number, _: 'messageActionChatDeleteUser' | 'messageActionChatLeave', user_id = BOT_ID) => ({
    _: 'messageService',
    mid,
    peerId: PEER_ID,
    pFlags: {},
    action: {_, user_id}
  } as any as Message.messageService);

  describe.each(['messageActionChatDeleteUser', 'messageActionChatLeave'] as const)('%s', (action) => {
    test.each<[string, (Message.message | Message.messageService)[], boolean, string]>([
      ['takes it off', [makeMessage(5, keyboard()), gone(6, action)], true, 'replyKeyboardHide'],
      ['of another member leaves it', [makeMessage(5, keyboard()), gone(6, action, 101 as UserId)], false, 'replyKeyboardMarkup'],
      ['older than the keyboard leaves it: the bot was brought back since', [makeMessage(5, keyboard()), gone(4, action)], false, 'replyKeyboardMarkup'],
      ['keeps it from coming back with an older page of the history', [gone(6, action), makeMessage(5, keyboard())], false, 'replyKeyboardHide']
    ])('%s', (_name, [first, second], changed, shown) => {
      const manager = makeManager();
      const storage = makeStorage();
      manager.mergeReplyKeyboard(storage, first);
      expect(manager.mergeReplyKeyboard(storage, second)).toBe(changed);
      expect(storage.replyMarkup?._).toBe(shown);
    });
  });
});

describe('layer 229 force_reply markups', () => {
  test('tracks an inline markup that forces a reply as the last keyboard', () => {
    const manager = makeManager();
    const storage = makeStorage();
    const markup: ReplyMarkup.replyInlineMarkup = {
      _: 'replyInlineMarkup',
      pFlags: {force_reply: true},
      rows: []
    };

    expect(manager.mergeReplyKeyboard(storage, makeMessage(5, markup))).toBe(true);
    expect(storage.replyMarkup).toBe(markup);
    expect(markup.mid).toBe(5);
    expect(markup.fromId).toBe(BOT_ID.toPeerId(false));
  });

  test('leaves an ordinary inline markup inside its own bubble', () => {
    const manager = makeManager();
    const storage = makeStorage();

    expect(manager.mergeReplyKeyboard(storage, makeMessage(6, {
      _: 'replyInlineMarkup',
      pFlags: {},
      rows: []
    }))).toBe(false);
    expect(storage.replyMarkup).toBeUndefined();
  });

  test('still tracks a reply keyboard that forces a reply', () => {
    const manager = makeManager();
    const storage = makeStorage();
    const markup: ReplyMarkup.replyKeyboardMarkup = {
      _: 'replyKeyboardMarkup',
      pFlags: {force_reply: true},
      rows: []
    };

    expect(manager.mergeReplyKeyboard(storage, makeMessage(7, markup))).toBe(true);
    expect(storage.replyMarkup).toBe(markup);
    expect(markup.mid).toBe(7);
  });
});

describe('two bots in a group: each takes off its own keyboard only', () => {
  const OTHER_BOT_ID = 101 as UserId;
  const hide = (): ReplyMarkup => ({_: 'replyKeyboardHide', pFlags: {}});

  test('as the messages come', () => {
    const manager = makeManager();
    const storage = makeStorage();
    manager.mergeReplyKeyboard(storage, makeMessage(5, keyboard()));

    expect(manager.mergeReplyKeyboard(storage, makeBotMessage(6, PEER_ID, OTHER_BOT_ID, hide()))).toBe(false);
    expect(storage.replyMarkup).toMatchObject({_: 'replyKeyboardMarkup', mid: 5});

    expect(manager.mergeReplyKeyboard(storage, makeMessage(7, hide()))).toBe(true);
    expect(storage.replyMarkup?._).toBe('replyKeyboardHide');
  });

  /** The keyboard of the first bot's message and what came after it, loaded in one page */
  async function load(markup: ReplyMarkup, makeNext: (mid: number, peerId: PeerId) => Message.message) {
    vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);
    const {peerId, idsManager, mid} = makeChannelIds();
    const manager = makeChannelHistoryManager(idsManager, {getPeerId: (peer: any) => (peer.user_id as UserId).toPeerId(false)});
    vi.spyOn(manager, 'getMigration').mockReturnValue(undefined);
    // * the server gives the newest first
    const messages = [
      makeNext(mid(6), peerId),
      makeBotMessage(mid(5), peerId, BOT_ID, markup)
    ];
    vi.spyOn(manager, 'requestHistory').mockImplementation(async() => {
      messages.forEach((message) => manager.setMessageToStorage(manager.getHistoryMessagesStorage(peerId), message));
      return {_: 'messages.channelMessages', messages, count: 2, chats: [], users: [], topics: [], pts: 1, pFlags: {}} as any;
    });

    // * the last message comes with its dialog, before the history
    manager.mergeReplyKeyboard(manager.getHistoryStorage(peerId), messages[0]);
    await manager.getHistory({peerId, limit: 2});
    return manager.getHistoryStorage(peerId).replyMarkup as ReplyMarkup.replyKeyboardMarkup;
  }

  test.each([
    ['another bot\'s hide leaves it', OTHER_BOT_ID, 'replyKeyboardMarkup'],
    ['its own bot\'s hide takes it off', BOT_ID, 'replyKeyboardHide']
  ])('as the history is loaded: %s', async(_case, hiddenBy, shown) => {
    const markup = await load(keyboard(), (mid, peerId) => makeBotMessage(mid, peerId, hiddenBy, hide()));
    expect(markup._).toBe(shown);
  });

  test('as the history is loaded: one for a single use is spent by the phone number shared with it', async() => {
    const single: ReplyMarkup = {_: 'replyKeyboardMarkup', pFlags: {single_use: true}, rows: []};
    const markup = await load(single, (mid, peerId) => ({
      _: 'message', mid, id: mid, peerId, date: 2, message: '', pFlags: {out: true}, media: {_: 'messageMediaContact'}
    } as any));
    expect(markup.pFlags.hidden).toBe(true);
  });
});

describe('a selective keyboard', () => {
  const keyboard = (): ReplyMarkup.replyKeyboardMarkup => ({
    _: 'replyKeyboardMarkup',
    pFlags: {selective: true},
    rows: [{_: 'keyboardButtonRow', buttons: [{_: 'keyboardButton', text: 'Yes', type: {_: 'buttonTypeDefault'}}]}]
  });

  test('is shown to whom its message mentions or answers', () => {
    const manager = makeManager();
    const storage = makeStorage();
    const message = makeMessage(5, keyboard());
    message.pFlags.mentioned = true;

    expect(manager.mergeReplyKeyboard(storage, message)).toBe(true);
    expect(storage.replyMarkup).toBe(message.reply_markup);
  });

  test('is not shown to anyone else, nor does it hide the keyboard there is', () => {
    const manager = makeManager();
    const storage = makeStorage();
    const shown = makeMessage(5, {...keyboard(), pFlags: {}});
    manager.mergeReplyKeyboard(storage, shown);

    expect(manager.mergeReplyKeyboard(storage, makeMessage(6, keyboard()))).toBe(false);
    expect(manager.mergeReplyKeyboard(storage, makeMessage(7, {_: 'replyKeyboardHide', pFlags: {selective: true}}))).toBe(false);
    expect(storage.replyMarkup).toBe(shown.reply_markup);
  });
});
