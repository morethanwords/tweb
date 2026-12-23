import {describe, expect, test, vi} from 'vitest';
import {getFileURL} from '@helpers/fileName';

const serviceWorkerInvokeVoid = vi.fn();
let toggleStreamInUse: (payload: any) => void;

vi.mock('@lib/serviceWorker/index.service', async() => ({
  getMtprotoMessagePort: (): undefined => undefined,
  log: (await import('@/tests/helpers/silentLogger')).default(),
  serviceMessagePort: {invokeVoid: serviceWorkerInvokeVoid, invoke: vi.fn()}
}));
vi.mock('@lib/files/cacheStorage', () => ({default: class {}}));
vi.mock('@lib/hls/initVideoHls', () => ({initVideoHls: () => {}}));
// * the tab's messages to the service worker reach it at once
vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    serviceMessagePort: {
      invokeVoid: (type: string, payload: any) => type === 'toggleStreamInUse' && toggleStreamInUse(payload)
    }
  }
}));

const streamURL = (docId: string) => getFileURL('stream', {
  dcId: 2,
  location: {_: 'inputDocumentFileLocation', id: docId, access_hash: '1', file_reference: [], thumb_size: ''},
  size: 10 * 1024 * 1024,
  mimeType: 'video/mp4'
});

describe('a video streamed through the service worker', () => {
  test('keeps its stream when its source becomes another of the same file', async() => {
    ({toggleStreamInUse} = await import('@lib/serviceWorker/stream'));
    const {default: createVideo} = await import('@helpers/dom/createVideo');
    const cancels = () => serviceWorkerInvokeVoid.mock.calls.filter(([type]) => type === 'cancelFilePartRequests');

    const video = createVideo({});
    video.src = streamURL('5');
    video.src = streamURL('5') + '?_crbug1250841';
    expect(cancels(), 'the stream was dropped in the swap').toHaveLength(0);

    video.src = streamURL('6');
    expect(cancels()).toHaveLength(1);
    expect(cancels()[0][1]).toEqual(expect.objectContaining({docId: '5'}));
  });
});
