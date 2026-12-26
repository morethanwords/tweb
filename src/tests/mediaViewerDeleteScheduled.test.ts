// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {ChatType} from '@components/chat/chatType';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const showDeleteMessagesPopup = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/deleteMessages', () => ({default: showDeleteMessagesPopup}));

const CHANNEL_ID = (5 as ChatId).toPeerId(true);

let AppMediaViewer: typeof import('@components/mediaViewer').default;

function makeViewer(isScheduled?: boolean) {
  return new AppMediaViewer().setSearchContext({
    peerId: CHANNEL_ID,
    inputFilter: {_: 'inputMessagesFilterPhotoVideo'},
    useSearch: false,
    isScheduled
  });
}

async function deleteFromViewer(isScheduled: boolean) {
  const viewer = makeViewer(isScheduled);
  const message = {_: 'message', peerId: CHANNEL_ID, mid: 5, pFlags: {}};
  (viewer as any).target = {peerId: CHANNEL_ID, mid: 5, message, element: document.createElement('img')};
  await viewer.onDeleteClick();
  return showDeleteMessagesPopup.mock.lastCall;
}

async function shownActions(pFlags: Record<string, boolean>, isScheduled?: boolean) {
  const viewer = makeViewer(isScheduled);
  (viewer as any).managers = {
    appPeersManager: {noForwards: async() => false},
    appMessagesManager: {canForward: async() => true, canDeleteMessage: async() => true}
  };
  const setVisibility = vi.spyOn(viewer as any, 'setMessageActionVisibility').mockImplementation(() => {});
  vi.spyOn(viewer as any, '_openMedia').mockResolvedValue(undefined);
  vi.spyOn(viewer as any, 'setCaption').mockImplementation(() => {});
  const message = {
    _: 'message', peerId: CHANNEL_ID, mid: 5, fromId: CHANNEL_ID, date: 0, message: '', pFlags,
    media: {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: 1, pFlags: {}, sizes: []}}
  };
  void viewer.openMedia({message, target: document.createElement('img')} as any);
  await vi.waitFor(() => expect(setVisibility.mock.calls.length).toBeGreaterThan(1));
  return setVisibility.mock.lastCall![0];
}

beforeAll(async() => {
  stubBrowserGlobals();
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  // * the viewer's module graph is large: transforming it the first time takes a while
  ({default: AppMediaViewer} = await import('@components/mediaViewer'));
}, 120_000);

test('a scheduled message is deleted from the queue', async() => {
  expect(await deleteFromViewer(true)).toEqual([CHANNEL_ID, [5], ChatType.Scheduled, expect.any(Function)]);
});

test('a published message is deleted from the chat', async() => {
  expect(await deleteFromViewer(false)).toEqual([CHANNEL_ID, [5], ChatType.Chat, expect.any(Function)]);
});

test('a published message can be forwarded and saved', async() => {
  expect(await shownActions({})).toMatchObject({cantForward: false, cantDownload: false});
});

test.each([
  ['a scheduled message', {is_scheduled: true}, true],
  ['a welcome message', {ephemeral: true, welcome_template: true}, false]
])('%s can be saved, not forwarded: under its id the chat has another one', async(_, pFlags, isScheduled) => {
  expect(await shownActions(pFlags, isScheduled)).toMatchObject({cantForward: true, cantShareAtTime: true, cantDownload: false});
});
