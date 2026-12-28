import {vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {setEnvironment} from '@environment/utils';
import {Document, InputPeer, Message, Updates} from '@layer';
import {logger, LogTypes} from '@lib/logger';
import type {ApiFileManager} from '@appManagers/apiFileManager';
import {makeTimeManager} from '@/tests/helpers/deviceClock';

export function makeDocumentMakingManager(managers: Record<string, unknown> = {}) {
  setEnvironment({
    IMAGE_MIME_TYPES_SUPPORTED: new Set(),
    VIDEO_MIME_TYPES_SUPPORTED: new Set()
  } as any);
  const manager = new AppMessagesManager();
  Object.assign(manager as any, {
    appDocsManager: {saveDoc: (document: Document.document) => document},
    ...managers
  });
  return manager;
}

export const peerId = (42 as UserId).toPeerId(false);
export const inputPeer: InputPeer.inputPeerUser = {
  _: 'inputPeerUser',
  user_id: 42,
  access_hash: '1'
};

/** The server's answer that names the messages it has sent */
export const answerSending = (randomIds: string[]): Updates.updates => ({
  ...makeUpdates(),
  updates: randomIds.map((random_id, idx) => ({_: 'updateMessageID', id: 200 + idx, random_id}))
});

export function makeUpdates(): Updates.updates {
  return {
    _: 'updates',
    updates: [],
    users: [],
    chats: [],
    date: 0,
    seq: 0
  };
}

export function makeMessagesManager() {
  const manager = new AppMessagesManager();
  const invokeApi = vi.fn().mockResolvedValue(makeUpdates());
  const invokeApiAfter = vi.fn().mockResolvedValue(makeUpdates());
  const optimisticMessages: Message.message[] = [];

  Object.assign(manager as any, {
    apiManager: {
      getAppConfig: vi.fn().mockResolvedValue({}),
      invokeApi,
      invokeApiAfter
    },
    apiUpdatesManager: {
      processLocalUpdate: vi.fn(),
      processPaidMessageUpdate: vi.fn(),
      processUpdateMessage: vi.fn(),
      releaseReservedStars: vi.fn()
    },
    pendingByRandomId: {},
    appPeersManager: {
      getInputPeerById: () => inputPeer,
      getPeerMigratedTo: (): PeerId | undefined => undefined,
      isChannel: () => false,
      isAnyGroup: () => false
    },
    appNotificationsManager: {isSilentPosting: () => false},
    appUsersManager: {isBot: () => false},
    repayRequestHandler: {tryRegisterRequest: vi.fn()},
    timeManager: makeTimeManager(0),
    appProfileManager: {isEphemeralBotCommand: vi.fn().mockReturnValue(false)},
    rootScope: {dispatchEvent: vi.fn(), premium: true}
  });

  vi.spyOn(manager, 'checkSendOptions').mockResolvedValue({
    config: {message_length_max: 4},
    appConfig: {emojies_send_dice: ['🎲']}
  } as any);
  vi.spyOn(manager, 'generateOutgoingMessage').mockImplementation(() => ({
    _: 'message',
    id: -1,
    mid: -1,
    peerId,
    pFlags: {},
    message: '',
    random_id: '1',
    promise: deferredPromise<void>()
  } as any));
  vi.spyOn(manager, 'beforeMessageSending').mockImplementation((message) => {
    optimisticMessages.push(message);
    void message.send?.();
    return undefined;
  });
  vi.spyOn(manager as any, 'onMessagesSendError').mockImplementation(() => {});

  return {invokeApi, invokeApiAfter, manager, optimisticMessages};
}

export function makeFileSendingManager(
  upload: (options: Parameters<ApiFileManager['upload']>[0]) => unknown,
  pendingByRandomId: {[randomId: string]: any} = {}
) {
  const sending = makeMessagesManager();
  Object.assign(sending.manager as any, {
    log: logger('MESSAGES', LogTypes.None),
    tempMids: {},
    pendingByRandomId,
    uploadFilePromises: {},
    apiFileManager: {upload},
    sendSmthLazyLoadQueue: {push: ({load}: {load: () => void}) => load()}
  });
  vi.spyOn(sending.manager as any, 'getEphemeralSendContext').mockReturnValue(undefined);
  vi.spyOn(sending.manager, 'setTyping').mockResolvedValue(true);
  return sending;
}
