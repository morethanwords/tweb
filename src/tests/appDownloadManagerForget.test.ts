vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    getCacheContext: vi.fn(() => ({downloaded: 0, type: '', url: ''}))
  }
}));

import {AppDownloadManager} from '@lib/appDownloadManager';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';
import deferred from '@/tests/helpers/deferred';
import type {Document} from '@layer';

const makeDocument = (id: DocId) => ({
  _: 'document',
  pFlags: {},
  id,
  access_hash: '1',
  file_reference: new Uint8Array(),
  date: 0,
  mime_type: 'application/pdf',
  size: 10,
  dc_id: 1,
  attributes: [],
  thumbs: []
}) as unknown as Document.document;

function makeManager(downloadMedia: (options: any) => Promise<Blob>) {
  const manager = new AppDownloadManager();
  (manager as any).managers = {apiFileManager: {downloadMedia}};
  return manager;
}

describe('AppDownloadManager.forgetDownload', () => {
  it('lets go of a file downloaded whole that is in, and the next ask downloads it anew', async() => {
    const media = makeDocument('forgotten-in');
    const bytes = new Blob(['again']);
    const downloadMedia = vi.fn().mockResolvedValueOnce(new Blob(['first'])).mockResolvedValueOnce(bytes);
    const manager = makeManager(downloadMedia);

    const first = manager.downloadMedia({media});
    await first;
    expect(manager.downloadMedia({media})).toBe(first);

    manager.forgetDownload({media});
    const again = manager.downloadMedia({media});
    expect(again).not.toBe(first);
    await expect(again).resolves.toBe(bytes);
    expect(downloadMedia).toHaveBeenCalledTimes(2);
  });

  it('lets go of one on its way as it comes, without pushing the kept ones out', async() => {
    const kept = makeDocument('kept');
    const large = makeDocument('forgotten-on-its-way');
    const coming = deferred<Blob>();
    const downloadMedia = vi.fn((options: any) => {
      return options.media === kept ? Promise.resolve(new Blob(['kept'])) : coming.promise;
    });
    const manager = makeManager(downloadMedia);

    const keptDownload = manager.downloadMedia({media: kept});
    await keptDownload;

    const pending = manager.downloadMedia({media: large});
    manager.forgetDownload({media: large});
    // * on its way: the one asked for is the same download
    expect(manager.downloadMedia({media: large})).toBe(pending);
    const {fileName} = getDownloadMediaDetails({media: large});
    (manager as any).progress[fileName] = {done: 1, fileName, total: 2, offset: 0}; // * (as a download_progress sets it)

    // * larger than the whole budget of the downloads kept
    coming.resolve(new Blob([new Uint8Array(33 * 1024 * 1024)]));
    await pending;
    await Promise.resolve();
    expect((manager as any).progress[fileName]).toBeUndefined();
    expect(manager.downloadMedia({media: kept})).toBe(keptDownload);
    expect(manager.downloadMedia({media: large})).not.toBe(pending);
  });
});
