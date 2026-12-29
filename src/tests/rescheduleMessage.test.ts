// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {makeMessageContextMenuButtons} from '@/tests/helpers/messageContextMenu';
import {ChatType} from '@components/chat/chatType';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {Message, PageBlock} from '@layer';

const PEER_ID = (42).toPeerId(false);
const NEW_DATE = 2000;

const makeScheduled = (extra: Partial<Message.message>) => ({
  _: 'message',
  id: 7,
  mid: 7,
  peerId: PEER_ID,
  peer_id: {_: 'peerUser', user_id: 42},
  date: 1000,
  message: '',
  pFlags: {out: true, is_scheduled: true},
  ...extra
} as Message.message);

function changeTime(message: Message.message, invokeApi: (method: string, params: any) => Promise<any>, repeatPeriod?: number) {
  const manager = new AppMessagesManager();
  Object.assign(manager as any, {
    apiManager: {invokeApi, getAppConfig: async() => ({})},
    appPeersManager: {getInputPeerById: () => ({_: 'inputPeerUser', user_id: 42, access_hash: '1'})},
    apiUpdatesManager: {processUpdateMessage: vi.fn()},
    log: {error: vi.fn()}
  });
  vi.spyOn(manager as any, 'invalidateRichMessage').mockImplementation(() => {});

  const input = {
    messageInput: document.createElement('div'),
    scheduleDate: undefined as number | undefined,
    scheduleRepeatPeriod: undefined as number | undefined,
    scheduleSending: (callback: () => void) => {
      input.scheduleDate = NEW_DATE;
      input.scheduleRepeatPeriod = repeatPeriod;
      callback();
    },
    onMessageSent: vi.fn()
  };
  const button = makeMessageContextMenuButtons(message, {
    chat: {type: ChatType.Scheduled, input},
    managers: {appMessagesManager: manager}
  }).get('MessageScheduleEditTime') as any;
  button.onClick();
}

// * the server keeps what an edit does not name, and replaces what it does
test.each([
  ['a rich message', {rich_message: {_: 'richMessage', pFlags: {}, blocks: [], photos: [], documents: []}}],
  ['a rich message only a part of which came', {rich_message: {_: 'richMessage', pFlags: {part: true}, blocks: [], photos: [], documents: []}}],
  ['a caption above its media', {message: 'caption', pFlags: {out: true, is_scheduled: true, invert_media: true}, media: {_: 'messageMediaPhoto', pFlags: {}}}],
  ['a text whose link preview was removed', {message: 'https://telegram.org'}],
  ['a text with Markdown characters in it', {message: '2 **3** 4'}]
] as [string, Partial<Message.message>][])('another time for %s changes its time alone', async(_, extra) => {
  const invokeApi = vi.fn(async(_method: string, _params: any) => ({_: 'updates', updates: [], users: [], chats: [], date: 0, seq: 0}));
  changeTime(makeScheduled(extra), invokeApi);

  await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledTimes(1));
  const [method, params] = invokeApi.mock.calls[0];
  expect(method).toBe('messages.editMessage');
  const sent = Object.keys(params).filter((key) => params[key] !== undefined).sort();
  expect(sent).toEqual(['id', 'peer', 'schedule_date']);
  expect(params).toMatchObject({id: 7, schedule_date: NEW_DATE});
});

// * seen on the server: a period that is not named stays, unless a text comes with the edit
test.each([
  ['stopped', undefined, {message: 'caption', entities: [{_: 'messageEntityBold', offset: 0, length: 7}], invert_media: true, no_webpage: false}],
  ['changed', 604800, {schedule_repeat_period: 604800, message: undefined}]
])('the repeating of a message is %s, its caption stays above the media', async(_, repeatPeriod, expected) => {
  const invokeApi = vi.fn(async(_method: string, _params: any) => ({_: 'updates', updates: [], users: [], chats: [], date: 0, seq: 0}));
  changeTime(makeScheduled({
    message: 'caption',
    entities: [{_: 'messageEntityBold', offset: 0, length: 7}],
    pFlags: {out: true, is_scheduled: true, invert_media: true},
    media: {_: 'messageMediaPhoto', pFlags: {}},
    schedule_repeat_period: 86400
  }), invokeApi, repeatPeriod);

  await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledTimes(1));
  expect(invokeApi.mock.calls[0][1]).toMatchObject(expected);
});

test('the repeating is stopped with a text that is not read as Markdown anew', async() => {
  const invokeApi = vi.fn(async(_method: string, _params: any) => ({_: 'updates', updates: [], users: [], chats: [], date: 0, seq: 0}));
  changeTime(makeScheduled({message: '2 **3** 4', schedule_repeat_period: 86400}), invokeApi);

  await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledTimes(1));
  expect(invokeApi.mock.calls[0][1]).toMatchObject({message: '2 **3** 4', schedule_date: NEW_DATE});
});

// * tdesktop sends the page again
test('the repeating of a rich message is stopped with the message itself', async() => {
  const blocks: PageBlock[] = [{_: 'pageBlockHeading1', text: {_: 'textPlain', text: 'Title'}}];
  const invokeApi = vi.fn(async(_method: string, _params: any) => ({_: 'updates', updates: [], users: [], chats: [], date: 0, seq: 0}));
  changeTime(makeScheduled({
    rich_message: {_: 'richMessage', pFlags: {}, blocks, photos: [], documents: []},
    schedule_repeat_period: 86400
  }), invokeApi);

  await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledTimes(1));
  const [, params] = invokeApi.mock.calls[0];
  expect(params).toMatchObject({rich_message: {_: 'inputRichMessage', blocks}, schedule_date: NEW_DATE});
  expect(params.message).toBeUndefined();
  expect(params.schedule_repeat_period).toBeUndefined();
});

test('a rich message known only in part is not cut to that part', async() => {
  const invokeApi = vi.fn(async(_method: string, _params: any) => ({_: 'updates', updates: [], users: [], chats: [], date: 0, seq: 0}));
  changeTime(makeScheduled({
    rich_message: {_: 'richMessage', pFlags: {part: true}, blocks: [], photos: [], documents: []},
    schedule_repeat_period: 86400
  }), invokeApi);

  await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledTimes(1));
  expect(invokeApi.mock.calls[0][1].rich_message).toBeUndefined();
});
