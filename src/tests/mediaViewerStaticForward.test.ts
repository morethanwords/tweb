// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

let AppMediaViewerStatic: typeof import('@components/mediaViewer/static').default;

beforeAll(async() => {
  stubComponentGlobals();
  ({default: AppMediaViewerStatic} = await import('@components/mediaViewer/static'));
}, 120_000);

test.each([
  ['with a message of the history', 5, false],
  ['with none, as in a scheduled poll', undefined, true]
])('a picture %s: whether Forward is hidden', (_, mid, hidden) => {
  const viewer: any = new AppMediaViewerStatic();
  vi.spyOn(viewer, '_openMedia').mockResolvedValue(undefined);
  viewer.openMedia({
    media: {_: 'photo', id: 1, pFlags: {}, sizes: []},
    element: document.createElement('img'),
    fromId: 1,
    peerId: 1,
    timestamp: 0,
    fromRight: 0,
    mid
  });
  expect(viewer.buttons.forward.classList.contains('hide')).toBe(hidden);
});
