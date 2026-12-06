import {afterEach, beforeAll, describe, expect, test, vi} from 'vitest';
import {fileInMessage, loadWrapDocument} from '@/tests/helpers/wrapDocumentFixture';
import deferredPromise from '@helpers/cancellablePromise';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';

/*
 * A file shown in more than one place (another message, shared media, another tab) shows a save of it started in one
 * of them everywhere. The other rows used to be clicked by script for that, which started a download of the file
 * whenever none was on its way any more - with the automatic download of files off, and over and over, as each new
 * download's own news clicked the rows again. A row that shows a download started elsewhere only joins it.
 */

vi.mock('@components/wrappers/photo', () => ({default: async() => ({images: {}})}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let wrapDocument: typeof import('@components/wrappers/document').default;
let rootScope: typeof import('@lib/rootScope').default;
const downloadMedia = vi.fn((_options: any) => deferredPromise<Blob>());

beforeAll(async() => {
  wrapDocument = await loadWrapDocument();
  rootScope = (await import('@lib/rootScope')).default;
  const appDownloadManager = (await import('@lib/appDownloadManager')).default;
  appDownloadManager.construct({apiFileManager: {downloadMedia, cancelDownload: vi.fn()}} as any);
  registerHotReloadGuard({appImManager: {} as any});
});

// * `downloading`: the file on its way as the row is drawn — saved to the disk (streamed), or downloaded whole to be read in
// * the app (a PDF, a Markdown file)
async function renderRow(id: string, options: {downloading?: 'saved' | 'read', autoDownloadSize?: number} = {}) {
  const doc = {_: 'document', id, file_name: 'archive.zip', mime_type: 'application/zip', size: 30 * 1024 * 1024};
  const {fileName: onItsWay} = getDownloadMediaDetails({media: doc as any, downloadId: options.downloading === 'saved' ? '1' : undefined});
  const element = await wrapDocument(fileInMessage(doc, {
    cacheContext: {downloaded: 0, url: '', type: 'full'} as any,
    autoDownloadSize: options.autoDownloadSize,
    managers: {apiFileManager: {isDownloading: async(fileNames: string[]) => !!options.downloading && fileNames.includes(onItsWay)}} as any
  }));
  document.body.append(element);
  return element;
}

describe('a file row showing a download started elsewhere', () => {
  afterEach(() => {
    document.body.replaceChildren();
    downloadMedia.mockClear();
  });

  test('joins the download it hears of and starts none', async() => {
    await renderRow('11');
    expect(downloadMedia).not.toHaveBeenCalled();

    rootScope.dispatchEventSingle('document_downloading', '11');
    expect(downloadMedia).toHaveBeenCalledOnce();
    expect(downloadMedia.mock.calls[0][0]).toMatchObject({onlyAttach: true});
  });

  test.each(['saved' as const, 'read' as const])('drawn while the file is being %s, joins that download and starts none', async(downloading) => {
    const element = await renderRow('12' + downloading, {downloading});
    expect(downloadMedia).toHaveBeenCalledOnce();
    expect(downloadMedia.mock.calls[0][0]).toMatchObject({onlyAttach: true});
    expect(element.classList.contains('downloading')).toBe(true);
  });

  test('still downloads the file by itself when the automatic download of files takes it', async() => {
    await renderRow('13', {autoDownloadSize: Infinity});
    expect(downloadMedia).toHaveBeenCalledOnce();
    expect(downloadMedia.mock.calls[0][0].onlyAttach).toBeUndefined();
  });
});
