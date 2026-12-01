const mocks = vi.hoisted(() => ({
  getCacheContext: vi.fn()
}));

vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    getCacheContext: mocks.getCacheContext
  }
}));

import {AppDownloadManager} from '@lib/appDownloadManager';
import noop from '@helpers/noop';
import deferred from '@/tests/helpers/deferred';
import rootScope from '@lib/rootScope';
import makeError from '@helpers/makeError';
import pause from '@helpers/schedulers/pause';
import type {Document} from '@layer';

const makeDocument = (id: DocId) => ({
  _: 'document',
  pFlags: {},
  id,
  access_hash: '1',
  file_reference: new Uint8Array(),
  date: 0,
  mime_type: 'image/jpeg',
  size: 10,
  dc_id: 1,
  attributes: [],
  thumbs: []
}) as unknown as Document.document;

function makeManager(downloadMediaURL: (options: any) => Promise<string>) {
  const manager = new AppDownloadManager();
  (manager as any).managers = {
    apiFileManager: {
      downloadMediaURL
    }
  };
  return manager;
}

describe('AppDownloadManager object URL cache', () => {
  // * the tab's mirror holds no URL for the file
  beforeEach(() => {
    mocks.getCacheContext.mockReturnValue({downloaded: 0, type: '', url: ''});
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('drops a fulfilled object URL after mirror invalidation', async() => {
    const media = makeDocument('stale-url');
    const downloadMediaURL = vi.fn()
    .mockResolvedValueOnce('blob:test/previous')
    .mockResolvedValueOnce('blob:test/recreated');
    const manager = makeManager(downloadMediaURL);

    const first = manager.downloadMediaURL({media});
    await expect(first).resolves.toBe('blob:test/previous');

    const recreated = manager.downloadMediaURL({media});
    expect(recreated).not.toBe(first);
    await expect(recreated).resolves.toBe('blob:test/recreated');
    expect(downloadMediaURL).toHaveBeenCalledTimes(2);
  });

  it('keeps a fulfilled non-object URL without a thumb-cache entry', async() => {
    const media = makeDocument('stream-url');
    const downloadMediaURL = vi.fn().mockResolvedValue('stream/1');
    const manager = makeManager(downloadMediaURL);

    const first = manager.downloadMediaURL({media});
    await expect(first).resolves.toBe('stream/1');
    const second = manager.downloadMediaURL({media});

    expect(second).toBe(first);
    expect(downloadMediaURL).toHaveBeenCalledOnce();
  });

  it('lets a failed request of another kind for the file go: the next one of that kind asks again', async() => {
    const media = makeDocument('second-kind');
    const manager = makeManager(vi.fn().mockResolvedValue('stream/second-kind'));
    const downloadMedia = vi.fn()
    .mockRejectedValueOnce(makeError('UNKNOWN'))
    .mockResolvedValueOnce(new Blob(['x']));
    (manager as any).managers.apiFileManager.downloadMedia = downloadMedia;

    // * the file's URL is kept; its bytes asked for beside it (copying it to the clipboard) fail once
    await expect(manager.downloadMediaURL({media})).resolves.toBe('stream/second-kind');
    await expect(manager.downloadMedia({media})).rejects.toMatchObject({type: 'UNKNOWN'});

    await expect(manager.downloadMedia({media})).resolves.toBeInstanceOf(Blob);
    expect(downloadMedia).toHaveBeenCalledTimes(2);
  });

  it('starts one save for a save to disk retried at once after its failure, beside the file\'s URL', async() => {
    const media = makeDocument('save-retry');
    const manager = makeManager(vi.fn().mockResolvedValue('stream/save-retry'));
    const downloadMedia = vi.fn()
    .mockRejectedValueOnce(makeError('UNKNOWN'))
    .mockImplementation(() => new Promise(() => {}));
    (manager as any).managers.apiFileManager.downloadMedia = downloadMedia;
    await manager.downloadMediaURL({media});

    await manager.downloadMedia({media}, 'disc').catch(() => {
      manager.downloadMedia({media}, 'disc').catch(() => {});
    });
    await pause(0);

    // * a save on its way is joined by the next ask, not started beside it
    const next = manager.downloadMedia({media}, 'disc');
    expect(manager.downloadMedia({media}, 'disc')).toBe(next);
    expect(downloadMedia).toHaveBeenCalledTimes(2);
  });

  it('lets a download still on its way go when the tab switches accounts: the next account asks anew', async() => {
    const media = makeDocument('across-switch');
    let rejectFirst: (error: unknown) => void;
    const downloadMediaURL = vi.fn()
    .mockImplementationOnce(() => new Promise((_, reject) => rejectFirst = reject))
    .mockResolvedValueOnce('stream/next');
    const manager = makeManager(downloadMediaURL);
    manager.construct((manager as any).managers);

    const first = manager.downloadMediaURL({media});
    rootScope.dispatchEventSingle('account_switched', {from: 1, to: 2});
    const next = manager.downloadMediaURL({media});
    expect(next).not.toBe(first);

    // * what the previous account's request brings is dropped, and does not take the new one along
    rejectFirst(makeError('MIDDLEWARE'));
    await expect(first).rejects.toMatchObject({type: 'MIDDLEWARE'});
    await expect(next).resolves.toBe('stream/next');
    expect(manager.downloadMediaURL({media})).toBe(next);
    expect(downloadMediaURL).toHaveBeenCalledTimes(2);
  });
});

// A save to disk first asks the service worker to take the file (a ping, then the request it is to answer): a cancel
// while that is under way ends the save there, and nothing is downloaded once the service worker answers, or once it
// does not and the save would fall back to a plain download.
describe('AppDownloadManager save called off while the service worker is asked', () => {
  function makeSaving() {
    const downloadMedia = vi.fn(() => new Promise<Blob>(noop));
    const manager = new AppDownloadManager();
    (manager as any).managers = {
      apiFileManager: {downloadMedia, cancelDownload: vi.fn().mockResolvedValue(false)},
      appPollsManager: {getRandomIdByUploadingFileName: vi.fn().mockResolvedValue(undefined)}
    };

    const handshake = deferred<void>();
    const answer = (taken: boolean) => taken ? handshake.resolve() : handshake.reject();
    const save = manager.downloadMedia({media: makeDocument('saved'), downloadId: '7'}, 'disc', handshake.promise);
    save.catch(noop);
    return {downloadMedia, save, answer};
  }

  it.each([
    ['takes the file', true],
    ['does not answer', false]
  ])('downloads nothing when the service worker %s after the cancel', async(_, taken) => {
    const {downloadMedia, save, answer} = makeSaving();

    save.cancel();
    await expect(save).rejects.toMatchObject({type: 'DOWNLOAD_CANCELED'});
    answer(taken);
    await pause(0);

    expect(downloadMedia).not.toHaveBeenCalled();
  });

  it('downloads once the service worker takes the file, with nothing called off', async() => {
    const {downloadMedia, answer} = makeSaving();

    answer(true);

    await vi.waitFor(() => expect(downloadMedia).toHaveBeenCalledWith(expect.objectContaining({downloadId: '7'})));
  });
});
