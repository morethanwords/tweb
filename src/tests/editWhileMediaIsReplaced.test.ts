import '@helpers/peerIdPolyfill';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {Message} from '@layer';
import deferred from '@/tests/helpers/deferred';

// * a replacement ends with the caption it began with, so an edit made while its file uploads would be undone for everyone
// * (tdesktop: HistoryItem::allowsEdit wants !isEditingMedia())
describe('a message whose media is being replaced', () => {
  const peerId = (1 as UserId).toPeerId(false);

  function setup() {
    const manager = new AppMessagesManager() as any;
    const answer = deferred<any>();
    const message = {
      _: 'message', id: 7, mid: 7, peerId, pFlags: {}, date: 0, message: 'caption',
      peer_id: {_: 'peerUser', user_id: 1}
    } as unknown as Message.message;
    Object.assign(manager, {
      log: {error: vi.fn()},
      apiManager: {invokeApi: () => answer.promise},
      apiUpdatesManager: {processUpdateMessage: vi.fn()},
      appPeersManager: {getInputPeerById: vi.fn()},
      appUsersManager: {getSelf: () => ({id: peerId})},
      canMessageBeEdited: () => true,
      getMessagePeer: () => peerId,
      getMessageByPeer: (): undefined => undefined,
      runTempUpdateForMessageEdit: vi.fn(),
      pendingEditingMessages: new Map([[makeFullMid(message), {originalMessage: message}]])
    });
    const saving = manager.invokeEditMessageMedia({message, entities: []});
    return {manager, message, answer, saving};
  }

  test.each([
    ['taken', true],
    ['refused', false]
  ])('cannot be edited until the replacement is %s', async(_name, taken) => {
    const {manager, message, answer, saving} = setup();
    expect(await manager.canEditMessage(message)).toBe(false);
    expect(await manager.canEditMessage({...message, pFlags: {is_scheduled: true}})).toBe(true);

    if(taken) answer.resolve({});
    else answer.reject({type: 'MESSAGE_NOT_MODIFIED'});
    await saving;
    expect(await manager.canEditMessage(message)).toBe(true);
  });
});
