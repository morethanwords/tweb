import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {Message, MessageReactions} from '@layer';
import noop from '@helpers/noop';
import {chosenCount, count, emoji} from '@/tests/helpers/reactions';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {AppReactionsManager} from '@appManagers/appReactionsManager';

const channelId = 60 as ChatId;
const peerId = channelId.toPeerId(true);

const thumbsUp = (n: number): MessageReactions => ({
  _: 'messageReactions',
  pFlags: {},
  results: [count(emoji('👍'), n)]
});

function post(fields: Partial<Message.message> = {}): Message.message {
  return {
    _: 'message',
    id: 30,
    pFlags: {post: true},
    peer_id: {_: 'peerChannel', channel_id: channelId},
    date: 1000,
    message: 'Read more at https://first.example',
    reactions: thumbsUp(5),
    ...fields
  } as Message.message;
}

function setup(stored: Message.message) {
  const manager = new AppMessagesManager();
  const dispatchEvent = vi.fn();
  const processLocalUpdate = vi.fn();
  const appMessagesIdsManager = new AppMessagesIdsManager();
  Object.assign(manager as any, {
    messagesStorageByPeerId: {},
    pendingEditingMessages: new Map(),
    rootScope: {dispatchEvent, myId: 1},
    appMessagesIdsManager,
    appPeersManager: {
      isChannel: () => true,
      isForum: () => false,
      isBotforum: () => false,
      getOutputPeer: () => ({_: 'peerChannel', channel_id: channelId})
    },
    appGroupCallsManager: {onConferenceInviteMessageEdit: noop},
    apiUpdatesManager: {processLocalUpdate},
    dialogsStorage: {getAnyDialog: noop}
  });

  for(const method of [
    'dispatchTonConnectRequest',
    'invalidateRichMessage',
    'forgetAnchoredEphemeralsAtMids',
    'onMessageModification',
    'setDialogToStateIfMessageIsTop',
    'updateMessageContext',
    'handleEditedMessage',
    'getDialogOnly',
    'getThreadKey'
  ]) {
    vi.spyOn(manager as any, method).mockImplementation(noop);
  }

  vi.spyOn(manager as any, 'getMessagePeer').mockReturnValue(peerId);
  const mid = appMessagesIdsManager.generateMessageId(stored.id, channelId);
  const storage = manager.getHistoryMessagesStorage(peerId);
  vi.spyOn(manager, 'saveMessages').mockImplementation(((messages: Message.message[]) => {
    for(const message of messages) storage.set(mid, Object.assign(message, {peerId, mid}));
    return messages;
  }) as any);
  storage.set(mid, Object.assign(stored, {peerId, mid}));

  const edit = (message: Message.message) => {
    (manager as any).onUpdateEditMessage({_: 'updateEditChannelMessage', message, pts: 1, pts_count: 1});
  };

  const drawnAsEdit = () => dispatchedEvents(dispatchEvent, 'message_edit').length;
  const reactionsUpdated = () => processLocalUpdate.mock.calls.filter(([update]) => update._ === 'updateMessageReactions').map(([update]) => update.reactions);
  const reactionsShown = () => {
    Object.assign(manager as any, {appReactionsManager: new AppReactionsManager(), getMonoforumThreadId: noop, pushBatchUpdate: noop});
    (manager as any).appPeersManager.getPeerId = getPeerId;
    processLocalUpdate.mockImplementation((update) => (manager as any).onUpdateMessageReactions(update));
    return () => storage.get(mid)!.reactions;
  };
  return {edit, drawnAsEdit, reactionsUpdated, reactionsShown, manager, mid, dispatchEvent};
}

test('an edit refreshes the dialog only when its last pin quotes that message', () => {
  const {edit, manager, mid, dispatchEvent} = setup(post({message: 'Room 305'}));
  const topMessage = {
    _: 'messageService', id: 31, mid: mid + 1, peerId, peer_id: {_: 'peerChannel', channel_id: channelId},
    date: 1010, pFlags: {}, action: {_: 'messageActionPinMessage'}, reply_to_mid: mid - 1
  } as const;
  manager.getHistoryMessagesStorage(peerId).set(topMessage.mid, topMessage);
  const dialog = {peerId, top_message: topMessage.mid, topMessage};
  vi.mocked(manager.getDialogOnly).mockReturnValue(dialog as any);

  edit(post({message: 'Room 507', edit_date: 1100}));
  expect(dispatchedEvents(dispatchEvent, 'dialogs_multiupdate')).toHaveLength(0);

  manager.getHistoryMessagesStorage(peerId).set(topMessage.mid, {...topMessage, reply_to_mid: mid});
  edit(post({message: 'Room 508', edit_date: 1200}));
  expect(dispatchedEvents(dispatchEvent, 'dialogs_multiupdate')).toEqual([new Map([[peerId, {dialog}]])]);
});

test('new text that comes with new reactions is drawn', () => {
  const {edit, drawnAsEdit, reactionsUpdated} = setup(post());

  edit(post({message: 'Read more at https://other.example', edit_date: 1100, reactions: thumbsUp(6)}));

  expect(drawnAsEdit()).toBe(1);
  expect(reactionsUpdated()).toEqual([thumbsUp(6)]);
});

test('an edit date shown that comes with new reactions is drawn', () => {
  const {edit, drawnAsEdit} = setup(post());

  edit(post({edit_date: 1100, reactions: thumbsUp(6)}));

  expect(drawnAsEdit()).toBe(1);
});

test('new reactions alone, with an edit date hidden from view, update only the reactions', () => {
  const {edit, drawnAsEdit, reactionsUpdated} = setup(post({pFlags: {post: true, edit_hide: true}, edit_date: 1050}));

  edit(post({pFlags: {post: true, edit_hide: true}, edit_date: 1100, reactions: thumbsUp(6)}));

  expect(drawnAsEdit()).toBe(0);
  expect(reactionsUpdated()).toEqual([thumbsUp(6)]);
});

test('a rich message that came in part is drawn anew with new reactions', () => {
  const rich_message = {_: 'richMessage', pFlags: {part: true}, blocks: [], photos: [], documents: []} as NonNullable<Message.message['rich_message']>;
  const {edit, drawnAsEdit} = setup(post({rich_message}));

  edit(post({rich_message: {...rich_message}, reactions: thumbsUp(6)}));

  expect(drawnAsEdit()).toBe(1);
});

test('new text with the same reactions is drawn', () => {
  const {edit, drawnAsEdit, reactionsUpdated} = setup(post());

  edit(post({message: 'Read more at https://first.example/more', edit_date: 1100}));

  expect(drawnAsEdit()).toBe(1);
  expect(reactionsUpdated()).toEqual([]);
});

test('reactions sent the same to everyone keep the user\'s own chosen', () => {
  const like = emoji('👍');
  const {edit, drawnAsEdit, reactionsShown} = setup(post({
    pFlags: {post: true, edit_hide: true},
    edit_date: 1050,
    reactions: {_: 'messageReactions', pFlags: {}, results: [chosenCount(like, 5, 0)]}
  }));
  const shown = reactionsShown();

  edit(post({
    pFlags: {post: true, edit_hide: true},
    edit_date: 1100,
    reactions: {_: 'messageReactions', pFlags: {min: true}, results: [count(like, 6), count(emoji('🔥'), 1)]}
  }));

  expect(drawnAsEdit()).toBe(0);
  expect(shown()!.results).toEqual([chosenCount(like, 6, 0), count(emoji('🔥'), 1)]);
});
