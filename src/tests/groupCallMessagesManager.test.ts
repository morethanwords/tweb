import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {TextWithEntities} from '@layer';
import {serializeGroupCallMessage} from '@lib/calls/e2e/groupCallMessage';
import AppGroupCallMessagesManager from '@appManagers/appGroupCallMessagesManager';
import createDeferredCalls from '@/tests/helpers/deferredCalls';
import makeSilentLogger from '@/tests/helpers/silentLogger';
import {catchUpdates} from '@/tests/helpers/startManager';

const CALL = '100';
const INPUT_CALL = {_: 'inputGroupCall', id: CALL, access_hash: '1'};
const ME = 1 as PeerId;
const TTL = 10;

function setup() {
  const updates = catchUpdates();
  const events: {name: string, payload: any}[] = [];
  const {calls, invokeApi} = createDeferredCalls();

  const now = () => Math.floor(Date.now() / 1000);
  const manager = new AppGroupCallMessagesManager();
  const deliver = (update: any) => updates.dispatch(update);
  let onAppConfig: (appConfig: any) => void;
  Object.assign(manager, {
    rootScope: {
      addEventListener: (_name: 'app_config', listener: typeof onAppConfig) => onAppConfig = listener,
      dispatchEvent: (name: string, payload: any) => events.push({name, payload})
    },
    apiUpdatesManager: {
      addMultipleEventsListeners: updates.addMultipleEventsListeners,
      processUpdateMessage: (updates: any) => updates.updates.forEach(deliver)
    },
    appPeersManager: {
      peerId: ME,
      getPeerId: (peer: any) => peer.user_id,
      getInputPeerById: (peerId: number) => ({_: 'inputPeerUser', user_id: peerId})
    },
    appGroupCallsManager: {getGroupCallInput: () => INPUT_CALL},
    appUsersManager: {isPremium: (userId: number) => userId === 3},
    timeManager: {getServerTime: now},
    log: makeSilentLogger(),
    apiManager: {invokeApi}
  });
  (manager as any).after();

  const message = (id: number, text: string, options: {fromId?: PeerId, date?: number} = {}) => ({
    _: 'updateGroupCallMessage',
    call: INPUT_CALL,
    message: {
      _: 'groupCallMessage',
      pFlags: {},
      id,
      from_id: {_: 'peerUser', user_id: options.fromId ?? 2},
      date: options.date ?? now(),
      message: {_: 'textWithEntities', text, entities: [] as any[]}
    }
  });
  const taken = (id: number, text: string) => ({_: 'updates', updates: [
    {_: 'updateMessageID', id, random_id: calls[0].params.random_id},
    message(id, text, {fromId: ME})
  ]});
  const deleted = (...messages: number[]) => ({_: 'updateDeleteGroupCallMessages', call: INPUT_CALL, messages});
  const texts = () => manager.getMessages(CALL).map((m) => m.text.text);

  return {
    manager, deliver, message, taken, deleted, calls, invokeApi, events, texts, now,
    setAppConfig: (appConfig: any) => onAppConfig(appConfig)
  };
}

const text = (value: string) => ({_: 'textWithEntities' as const, text: value, entities: [] as any[]});

beforeEach(() => {
  vi.useFakeTimers({now: 5_000_000});
});

afterEach(() => {
  vi.useRealTimers();
});

describe('messages of a group call', () => {
  test('stand in the order they were said, and each goes when its time is up', () => {
    const {deliver, message, texts, now} = setup();
    const start = now();
    deliver(message(5, 'five', {date: start - 2}));
    deliver(message(3, 'three', {date: start - 6}));
    deliver(message(7, 'seven'));
    expect(texts()).toEqual(['three', 'five', 'seven']);

    vi.advanceTimersByTime((TTL - 6) * 1000);
    expect(texts()).toEqual(['five', 'seven']);
    vi.advanceTimersByTime(6000);
    expect(texts()).toEqual([]);
  });

  test('stay for as long as the app config says', () => {
    const {deliver, message, texts, setAppConfig} = setup();
    setAppConfig({group_call_message_ttl: 30});
    deliver(message(1, 'one'));
    vi.advanceTimersByTime(29_000);
    expect(texts()).toEqual(['one']);
    vi.advanceTimersByTime(1000);
    expect(texts()).toEqual([]);
  });

  test('those whose time was up before one joined are not shown', () => {
    const {deliver, message, events, now} = setup();
    deliver(message(1, 'old', {date: now() - TTL}));
    expect(events).toEqual([]);
  });

  test('one\'s own shows at once, last, and becomes the server\'s when it calls', async() => {
    const {manager, deliver, message, taken, calls, texts} = setup();
    deliver(message(5, 'five'));
    const sending = manager.sendMessage(CALL, text('mine'), ME);
    expect(texts()).toEqual(['five', 'mine']);
    const [, {key, pending}] = manager.getMessages(CALL);
    expect(pending).toBe(true);

    calls[0].deferred.resolve(taken(9, 'mine'));
    await sending;
    expect(texts()).toEqual(['five', 'mine']);
    expect(manager.getMessages(CALL)[1]).toMatchObject({key, id: 9, fromId: ME, pending: undefined});
  });

  test('its copy coming through the updates before the answer leaves it once', async() => {
    const {manager, deliver, message, taken, calls, texts} = setup();
    const sending = manager.sendMessage(CALL, text('mine'), ME);
    deliver(message(9, 'mine', {fromId: ME}));
    calls[0].deferred.resolve(taken(9, 'mine'));
    await sending;
    expect(texts()).toEqual(['mine']);
  });

  test('one\'s own waits for the answer however long it takes, and its time runs from there', async() => {
    const {manager, taken, calls, texts} = setup();
    const sending = manager.sendMessage(CALL, text('mine'), ME);
    vi.advanceTimersByTime(60_000);
    expect(texts()).toEqual(['mine']);

    calls[0].deferred.resolve(taken(9, 'mine'));
    await sending;
    vi.advanceTimersByTime((TTL - 1) * 1000);
    expect(texts()).toEqual(['mine']);
    vi.advanceTimersByTime(1000);
    expect(texts()).toEqual([]);
  });

  test('one the server refused is marked so, and goes in time too', async() => {
    const {manager, calls, texts} = setup();
    const sending = manager.sendMessage(CALL, text('mine'), ME);
    calls[0].deferred.reject({type: 'GROUPCALL_FORBIDDEN'});
    await sending;
    expect(manager.getMessages(CALL)[0]).toMatchObject({failed: true, pending: undefined});
    vi.advanceTimersByTime(TTL * 1000);
    expect(texts()).toEqual([]);
  });

  test('deleted ones go, the rest stay', () => {
    const {deliver, message, deleted, texts} = setup();
    [1, 2, 3].forEach((id) => deliver(message(id, '' + id)));
    deliver(deleted(2));
    expect(texts()).toEqual(['1', '3']);
  });

  test('no more than the last hundred are kept', () => {
    const {deliver, message, manager} = setup();
    for(let id = 1; id <= 105; ++id) deliver(message(id, '' + id));
    const messages = manager.getMessages(CALL);
    expect(messages.length).toBe(100);
    expect(messages[0].id).toBe(6);
  });

  test('every change is told for its call', () => {
    const {deliver, message, events} = setup();
    deliver(message(1, 'one'));
    const changed = {name: 'group_call_messages', payload: {callId: CALL}};
    expect(events).toEqual([changed]);
    vi.advanceTimersByTime(TTL * 1000);
    expect(events).toEqual([changed, changed]);
  });
});

describe('messages of a conference', () => {
  test('go encrypted to the tab that has the keys', () => {
    const {deliver, events} = setup();
    const data = Uint8Array.from([1, 2, 3]);
    deliver({
      _: 'updateGroupCallEncryptedMessage',
      call: INPUT_CALL,
      from_id: {_: 'peerUser', user_id: 2},
      encrypted_message: data
    });
    expect(events).toEqual([{name: 'group_call_encrypted_message', payload: {callId: CALL, fromId: 2, data}}]);
  });

  test('are shown once each, one member\'s random id taking nothing from another\'s message', () => {
    const {manager, texts} = setup();
    manager.addDecryptedMessage(CALL, 2 as PeerId, serializeGroupCallMessage('77', text('hello')));
    manager.addDecryptedMessage(CALL, 2 as PeerId, serializeGroupCallMessage('77', text('hello')));
    manager.addDecryptedMessage(CALL, 3 as PeerId, serializeGroupCallMessage('77', text('another\'s')));
    expect(texts()).toEqual(['hello', 'another\'s']);
    vi.advanceTimersByTime(TTL * 1000);
    expect(texts()).toEqual([]);
  });

  test('are the only ones marked as encrypted: the panel shows no plain one there', () => {
    const {manager, deliver, message} = setup();
    deliver(message(1, 'the server says'));
    manager.addDecryptedMessage(CALL, 2 as PeerId, serializeGroupCallMessage('77', text('hello')));
    expect(manager.getMessages(CALL).map(({encrypted}) => !!encrypted)).toEqual([false, true]);
  });

  test('are not the server\'s to delete', async() => {
    const {manager, deliver, deleted, calls, texts} = setup();
    manager.addDecryptedMessage(CALL, 2 as PeerId, serializeGroupCallMessage('77', text('hello')));
    const sending = manager.sendEncryptedMessage(CALL, text('mine'), Uint8Array.from([9]));
    calls[0].deferred.resolve(true);
    await sending;
    deliver(deleted(0, 1, 2, 3));
    expect(texts()).toEqual(['hello', 'mine']);
  });

  test('one the server did not take is marked so', async() => {
    const {manager, calls} = setup();
    const sending = manager.sendEncryptedMessage(CALL, text('mine'), Uint8Array.from([9]));
    calls[0].deferred.resolve(false);
    await sending;
    expect(manager.getMessages(CALL)[0]).toMatchObject({failed: true, pending: undefined});
  });

  test('are no longer than a message may be, an emoji counting as one', () => {
    const {manager, texts, setAppConfig} = setup();
    setAppConfig({group_call_message_length_limit: 4});
    ['👋👋👋👋', 'five5'].forEach((value, index) => {
      manager.addDecryptedMessage(CALL, 2 as PeerId, serializeGroupCallMessage('' + (index + 1), text(value)));
    });
    expect(texts()).toEqual(['👋👋👋👋']);
  });

  test('bytes that are no message add nothing', () => {
    const {manager, events} = setup();
    manager.addDecryptedMessage(CALL, 2 as PeerId, new TextEncoder().encode('{"_":"groupCallMessage"}'));
    expect(events).toEqual([]);
  });

  test('one\'s own leaves only encrypted, and shows as it was written', async() => {
    const {manager, calls, invokeApi} = setup();
    const encrypted = Uint8Array.from([9, 9]);
    const sending = manager.sendEncryptedMessage(CALL, text('mine'), encrypted);
    expect(invokeApi.mock.calls).toEqual([
      ['phone.sendGroupCallEncryptedMessage', {call: INPUT_CALL, encrypted_message: encrypted}]
    ]);
    expect(manager.getMessages(CALL)[0]).toMatchObject({fromId: ME, text: {text: 'mine'}, pending: true, encrypted: true});
    calls[0].deferred.resolve(true);
    await sending;
    expect(manager.getMessages(CALL)[0]).toMatchObject({pending: undefined, encrypted: true});
  });

  test('premium emoji stay only in a Premium user\'s message', () => {
    const {manager} = setup();
    const withEmoji: TextWithEntities = {
      _: 'textWithEntities',
      text: 'hi 👋',
      entities: [
        {_: 'messageEntityBold', offset: 0, length: 2},
        {_: 'messageEntityCustomEmoji', offset: 3, length: 2, document_id: '5368324170671202286'}
      ]
    };
    manager.addDecryptedMessage(CALL, 2 as PeerId, serializeGroupCallMessage('1', withEmoji));
    manager.addDecryptedMessage(CALL, 3 as PeerId, serializeGroupCallMessage('2', withEmoji));
    expect(manager.getMessages(CALL).map(({text}) => text.entities.length)).toEqual([1, 2]);
  });
});
