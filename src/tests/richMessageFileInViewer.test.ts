// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {imageFile, photo, richPhotoAndFile} from '@/tests/helpers/richMessages';
import type {MyInputMessagesFilter} from '@appManagers/appMessagesManager';

const downloadToDisc = vi.hoisted(() => vi.fn());
vi.mock('@lib/appDownloadManager', () => ({default: {downloadToDisc}}));

const PEER_ID = (5 as ChatId).toPeerId(true);

let AppMediaViewer: typeof import('@components/mediaViewer').default;

beforeAll(async() => {
  stubBrowserGlobals();
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  // * the viewer's module graph is large: transforming it the first time takes a while
  ({default: AppMediaViewer} = await import('@components/mediaViewer'));
}, 120_000);

test.each([
  ['its file among the files', 'inputMessagesFilterDocument', imageFile],
  ['its photo among the photos', 'inputMessagesFilterPhotoVideo', photo]
] as const)('a rich message is there for %s', async(_, inputFilter: MyInputMessagesFilter, media) => {
  const viewer = new AppMediaViewer().setSearchContext({peerId: PEER_ID, inputFilter: {_: inputFilter}, useSearch: false} as any);
  (viewer as any).target = {peerId: PEER_ID, mid: 5, message: richPhotoAndFile()};
  (viewer as any).getDownloadQueueId = () => 1;
  await viewer.onDownloadClick(undefined);
  expect(downloadToDisc.mock.lastCall![0].media).toBe(media);
});
