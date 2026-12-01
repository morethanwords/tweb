import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatSelection from '@components/chat/selection';
import {ChatType} from '@components/chat/chatType';
import {canReactToMessage} from '@components/chat/quickReaction';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import {setAppStateSilent} from '@stores/appState';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import {makeMessageContextMenuButtons} from '@/tests/helpers/messageContextMenu';
import {makeHistoryManager} from '@/tests/helpers/messagesHistory';
import type {Message} from '@layer';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

/**
 * A bot's answer still being streamed in has no id on the server yet: the temporary one it is shown under is the id of
 * the message before it plus a fraction, and rounded it names that message. Nothing that names a message to the server
 * is done to it - not offered, and not done by the shortcuts and popups that pick a message by themselves.
 */

const GROUP_ID = (50 as ChatId).toPeerId(true);
const BOT_ID = (3 as UserId).toPeerId(false);
const MEMBER_ID = (2 as UserId).toPeerId(false);

const BEFORE_MID = 10;
const STREAMED_MID = BEFORE_MID + 0.0001;

// * the message before it: another member's
const memberMessage = {
  _: 'message',
  mid: BEFORE_MID,
  peerId: GROUP_ID,
  fromId: MEMBER_ID,
  date: 0,
  message: 'my new address',
  pFlags: {}
} as any as Message.message;

function botMessage(streamed: boolean) {
  return {
    _: 'message',
    mid: streamed ? STREAMED_MID : BEFORE_MID + 1,
    peerId: GROUP_ID,
    fromId: BOT_ID,
    date: 0,
    message: 'forward this message to a friend',
    pFlags: streamed ? {currentlyTyping: true} : {}
  } as any as Message.message;
}

const ACTIONS = ['Reply', 'MessageContext.CopyMessageLink1', 'Message.Context.Pin', 'Forward', 'ReportChat'];

async function offeredActions(message: Message.message) {
  const buttons = makeMessageContextMenuButtons(message, {
    chat: {isMonoforum: false},
    peerId: GROUP_ID,
    messagePeerId: GROUP_ID,
    mid: message.mid,
    isLegacy: false,
    noForwards: false,
    managers: {
      appMessagesManager: {canEditMessage: async() => false},
      appPeersManager: {isChannel: async() => true, canPinMessage: async() => true}
    }
  });

  const offered: string[] = [];
  for(const action of ACTIONS) {
    if(await buttons.get(action).verify()) {
      offered.push(action);
    }
  }

  return offered;
}

function canSelect(message: Message.message) {
  const bubble = makeMessageBubble(message.peerId, message.mid);
  const selection = Object.assign(Object.create(ChatSelection.prototype), {
    chat: {type: ChatType.Chat},
    selectedMids: new Map()
  }) as ChatSelection;
  return selection.canSelectBubble(bubble);
}

function createManager(streamed: Message.message) {
  const manager = makeHistoryManager(GROUP_ID, [memberMessage, streamed]);
  const calls: {method: string, params: any}[] = [];
  manager.appPeersManager.getInputPeerById = (peerId: PeerId) => ({peerId});
  manager.appChatsManager = {getChannelInput: (chatId: ChatId) => ({chatId})};
  manager.apiManager = {invokeApiSingle: async(method: string, params: any) => calls.push({method, params})};
  return {manager: manager as AppMessagesManager, calls};
}

beforeAll(() => {
  setAppStateSilent('appConfig', {} as any);
});

describe('A bot\'s answer still being streamed in', () => {
  test('is offered no reply, link, pin, forward or report, which the same answer received whole is', async() => {
    expect(await offeredActions(botMessage(false))).toEqual(ACTIONS);
    expect(await offeredActions(botMessage(true))).toEqual([]);
  });

  test('cannot be reacted to or selected', () => {
    expect(canReactToMessage(botMessage(false))).toBe(true);
    expect(canSelect(botMessage(false))).toBe(true);
    expect(canReactToMessage(botMessage(true))).toBe(false);
    expect(canSelect(botMessage(true))).toBe(false);
  });

  test('is passed over by the reply shortcut, which picks the message before it', async() => {
    const {manager} = createManager(botMessage(true));
    const message = await manager.getFirstMessageToEdit({peerId: GROUP_ID, forReply: true, up: true});
    expect(message?.mid).toBe(BEFORE_MID);
  });

  test('is not reported as spam with its sender: no other message is', async() => {
    const {manager, calls} = createManager(botMessage(true));
    await manager.reportSpamMessages(GROUP_ID, BOT_ID, [STREAMED_MID]);
    expect(calls).toEqual([]);
  });
});
