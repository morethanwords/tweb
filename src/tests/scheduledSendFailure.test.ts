import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {AppMessagesManager, MessagesStorage} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {SliceEnd} from '@helpers/slicedArray';
import {logger, LogTypes} from '@lib/logger';
import {Message} from '@layer';

// A scheduled message is the scheduled list's until it is sent: one whose send fails stays there, marked failed, and
// one whose send is called off (its file's upload cancelled or failed) leaves it - neither is the chat's history, nor
// its shared media.

const peerId = (42 as UserId).toPeerId(false);
const PHOTOS = {_: 'inputMessagesFilterPhotos'} as const;

// * a message being sent, as the send puts it into its storage and among the pending ones
function putPending(manager: AppMessagesManager, storage: MessagesStorage, randomId: string, fields: Partial<Message.message>) {
  const tempId = manager.generateTempMessageId(peerId);
  const message = {
    _: 'message',
    id: tempId,
    mid: tempId,
    peerId,
    date: 0,
    message: '',
    random_id: randomId,
    storageKey: storage.key,
    pFlags: {out: true, is_outgoing: true},
    ...fields
  } as any as Message.message;
  manager.setMessageToStorage(storage, message);
  (manager as any).pendingByRandomId[randomId] = {peerId, tempId, storage};
  return message;
}

function setup() {
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);

  const manager = new AppMessagesManager();
  manager.clear(true);
  const dispatchEvent = vi.fn();
  const processLocalUpdate = vi.fn();
  Object.assign(manager as any, {
    log: logger('MESSAGES', LogTypes.None),
    pendingByRandomId: {},
    pendingTopMsgs: {},
    tempMids: {},
    appMessagesIdsManager: new AppMessagesIdsManager(),
    apiUpdatesManager: {processLocalUpdate},
    appPeersManager: {isChannel: () => false, isBroadcast: () => false, isMonoforum: () => false, isBotforum: () => false},
    appChatsManager: {isForum: () => false},
    rootScope: {dispatchEvent}
  });
  vi.spyOn(manager, 'getDialogOnly').mockReturnValue(undefined);
  const handleReleasingMessage = vi.spyOn(manager as any, 'handleReleasingMessage').mockImplementation(() => {});

  // * the chat's photos, all of them known: a photo sent now would go at their top
  const photos = manager.getSearchStorage({peerId, inputFilter: PHOTOS});
  photos.history.first.setEnd(SliceEnd.Both);
  photos.count = 0;

  // * photos being scheduled, as the send puts them into the scheduled list (`groupedId`: as one album)
  const scheduled = manager.getScheduledMessagesStorage(peerId);
  const schedule = (randomId: string, groupedId?: string) => {
    const message = putPending(manager, scheduled, randomId, {
      grouped_id: groupedId,
      pFlags: {out: true, is_outgoing: true, is_scheduled: true},
      media: {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: randomId, sizes: []} as any}
    });
    if(groupedId) {
      const album = (manager as any).groupedMessagesStorage[groupedId] ??= (manager as any).createMessageStorage(peerId, 'grouped');
      manager.setMessageToStorage(album, message);
    }

    return message;
  };

  const message = schedule('7');
  return {manager, dispatchEvent, processLocalUpdate, handleReleasingMessage, photos, scheduled, schedule, message, tempId: message.mid};
}

describe('a scheduled message', () => {
  test('whose send fails stays in the scheduled list only', () => {
    const {manager, photos, scheduled, tempId, message} = setup();

    (manager as any).onMessagesSendError([message], {type: 'SCHEDULE_TOO_MUCH'});

    expect(scheduled.get(tempId)?.error).toEqual({type: 'SCHEDULE_TOO_MUCH'});
    expect(manager.getHistoryMessagesStorage(peerId).has(tempId)).toBe(false);
    expect([...photos.history.first]).toEqual([]);
  });

  test('whose send is called off leaves the scheduled list, and nothing else is told of it', () => {
    const {manager, dispatchEvent, processLocalUpdate, scheduled, tempId, message} = setup();

    expect(manager.cancelPendingMessage(message.random_id)).toBe(true);

    expect(scheduled.has(tempId)).toBe(false);
    expect(dispatchEvent).toHaveBeenCalledWith('scheduled_delete', {peerId, mids: [tempId]});
    expect(processLocalUpdate).not.toHaveBeenCalled();
  });

  test('of an album whose send is called off leaves it, the album told what is left of it first', () => {
    const {manager, dispatchEvent, scheduled, schedule} = setup();
    const first = schedule('8', '100');
    const second = schedule('9', '100');

    manager.cancelPendingMessage(first.random_id);

    expect(scheduled.has(second.mid)).toBe(true);
    const events = dispatchEvent.mock.calls.filter(([name]) => name === 'grouped_edit' || name === 'scheduled_delete');
    expect(events.map(([name, details]) => [name, details.deletedMids ?? details.mids, details.messages?.map((message: Message.message) => message.mid)])).toEqual([
      ['grouped_edit', [first.mid], [second.mid]],
      ['scheduled_delete', [first.mid], undefined]
    ]);
  });

  test('whose send is called off to be sent again is released once, keeping its media', () => {
    const {manager, handleReleasingMessage, tempId, message} = setup();

    manager.cancelPendingMessage(message.random_id, true);

    expect(handleReleasingMessage.mock.calls.map(([released, , preserveMedia]: any[]) => [released.mid, preserveMedia])).toEqual([[tempId, true]]);
  });

  test('whose send is called off is not put back by its send failing afterwards', () => {
    const {manager, scheduled, tempId, message} = setup();

    manager.cancelPendingMessage(message.random_id);
    manager.toggleError(message, {type: 'UPLOAD_CANCELED'});

    expect(scheduled.has(tempId)).toBe(false);
    expect(manager.getHistoryMessagesStorage(peerId).has(tempId)).toBe(false);
  });
});

// * The same for any message: one called off is gone, while a failure of one still being sent shows on it.
describe('a message whose send fails', () => {
  test('is marked failed where it is, and not put back once its send is called off', () => {
    const {manager} = setup();
    const history = manager.getHistoryMessagesStorage(peerId);
    const sending = (randomId: string) => putPending(manager, history, randomId, {message: 'hi'});

    const failed = sending('10');
    const calledOff = sending('11');
    vi.spyOn(manager, 'processLocalDeleteMessages').mockImplementation(() => {});
    manager.cancelPendingMessage(calledOff.random_id);
    manager.toggleError(failed, {type: 'SLOWMODE_WAIT_10'});
    manager.toggleError(calledOff, {type: 'SLOWMODE_WAIT_10'});

    expect(history.get(failed.mid)?.error).toEqual({type: 'SLOWMODE_WAIT_10'});
    expect(history.has(calledOff.mid)).toBe(false);
  });
});
