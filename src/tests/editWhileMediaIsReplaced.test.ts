import '@helpers/peerIdPolyfill';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {Message} from '@layer';
import deferred from '@/tests/helpers/deferred';
import {makeTimeManager} from '@/tests/helpers/deviceClock';
import {reactionsOf} from '@/tests/helpers/reactions';

// * a replacement ends with the caption it began with, so an edit made while its file uploads would be undone for everyone
// * (tdesktop: HistoryItem::allowsEdit wants !isEditingMedia())
describe('a message whose media is being replaced', () => {
  const peerId = (1 as UserId).toPeerId(false);

  function setup({original, current, published}: {
    original?: Partial<Message.message>,
    current?: Partial<Message.message>,
    published?: Partial<Message.message>
  } = {}) {
    const manager = new AppMessagesManager() as any;
    const answer = deferred<any>();
    const message = {
      _: 'message', id: 7, mid: 7, peerId, pFlags: {}, date: 0, message: 'caption',
      peer_id: {_: 'peerUser', user_id: 1},
      ...original
    } as unknown as Message.message;
    const kept = current && {...message, pFlags: {...message.pFlags}, ...current};
    Object.assign(manager, {
      log: {error: vi.fn()},
      apiManager: {invokeApi: () => answer.promise},
      apiUpdatesManager: {processUpdateMessage: vi.fn()},
      appPeersManager: {getInputPeerById: vi.fn()},
      timeManager: makeTimeManager(0),
      appUsersManager: {getSelf: () => ({id: peerId})},
      canMessageBeEdited: () => true,
      getMessagePeer: () => peerId,
      getMessageByPeer: () => message.pFlags.is_scheduled ? {...message, pFlags: {}, ...published} : kept,
      getScheduledMessageByPeer: () => kept,
      releaseTemporaryMediaCache: vi.fn(),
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

  async function refuse(options: Parameters<typeof setup>[0]) {
    const {manager, answer, saving} = setup(options);
    answer.reject({type: 'MESSAGE_NOT_MODIFIED'});
    await saving;
    return {manager, restored: manager.runTempUpdateForMessageEdit.mock.calls[0]?.[0] as Message.message | undefined};
  }

  test('a refused replacement gives the caption back and keeps the reactions and views that came meanwhile', async() => {
    const reactions = reactionsOf({});
    const {restored} = await refuse({current: {message: 'new caption', reactions, views: 5, uploadingFileName: ['a']}});
    expect(restored).toMatchObject({message: 'caption', reactions, views: 5});
    expect(restored!.uploadingFileName).toBeUndefined();
  });

  test.each([
    ['above', {invert_media: true}, {}],
    ['below', {}, {invert_media: true}]
  ] as [string, Message.message['pFlags'], Message.message['pFlags']][])('a refused replacement leaves the caption %s the media, as it was', async(_name, was, became) => {
    const {restored} = await refuse({original: {pFlags: was}, current: {message: 'new caption', pFlags: became}});
    expect(!!restored!.pFlags.invert_media).toBe(!!was.invert_media);
  });

  test('a refused replacement in a scheduled message leaves alone the published one of the same id', async() => {
    const media = (id: string) => ({_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id}}) as unknown as Message.message['media'];
    const {manager, restored} = await refuse({
      original: {pFlags: {is_scheduled: true}},
      current: {message: 'new caption', media: media('scheduled')},
      published: {message: 'published', media: media('published')}
    });
    expect(manager.releaseTemporaryMediaCache.mock.calls).toEqual([[media('scheduled')]]);
    expect(restored).toMatchObject({message: 'caption', pFlags: {is_scheduled: true}});
  });

  test('a refused replacement does not bring back a scheduled message that has gone meanwhile', async() => {
    const {restored} = await refuse({original: {pFlags: {is_scheduled: true}}});
    expect(restored).toBeUndefined();
  });

  test('a refused replacement leaves an edit made elsewhere meanwhile', async() => {
    const {restored} = await refuse({current: {message: 'edited elsewhere', edit_date: 5}});
    expect(restored).toBeUndefined();
  });
});
