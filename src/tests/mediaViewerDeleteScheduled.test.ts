import '@helpers/peerIdPolyfill';
import {ChatType} from '@components/chat/chatType';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const showDeleteMessagesPopup = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/deleteMessages', () => ({default: showDeleteMessagesPopup}));

/**
 * A scheduled message and a published one are numbered apart, and the same number can be both. Deleted from the media
 * viewer opened on the scheduled ones, a message is taken from the queue - never the published message of its number.
 */

const CHANNEL_ID = (5 as ChatId).toPeerId(true);

let AppMediaViewer: typeof import('@components/mediaViewer').default;

async function deleteFromViewer(isScheduled: boolean) {
  const viewer = new AppMediaViewer().setSearchContext({
    peerId: CHANNEL_ID,
    inputFilter: {_: 'inputMessagesFilterPhotoVideo'},
    useSearch: false,
    isScheduled
  });
  const message = {_: 'message', peerId: CHANNEL_ID, mid: 5, pFlags: {}};
  (viewer as any).target = {peerId: CHANNEL_ID, mid: 5, message, element: document.createElement('img')};
  await viewer.onDeleteClick();
  return showDeleteMessagesPopup.mock.lastCall;
}

beforeAll(async() => {
  stubBrowserGlobals();
  // * what the viewer's imports load on their own (language data, emoji) is not this test's business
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
