// @vitest-environment ./src/tests/domEnv.ts
import {fileInMessage, loadWrapDocument} from '@/tests/helpers/wrapDocumentFixture';
import deferredPromise from '@helpers/cancellablePromise';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {setAccountLocking} from '@lib/accounts/getCurrentAccount';

vi.mock('@components/wrappers/photo', () => ({default: async() => ({images: {}})}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

// * only a press of the user's own opens a file, and one made here is never that: the row's handler is called with it
const press = vi.hoisted(() => ({handler: undefined as any}));
vi.mock('@helpers/dom/clickEvent', async(original) => ({
  ...await original<object>(),
  attachClickEvent: (_element: HTMLElement, handler: any) => press.handler = handler
}));

let wrapDocument: typeof import('@components/wrappers/document').default;
let appDownloadManager: typeof import('@lib/appDownloadManager').default;
beforeAll(async() => {
  wrapDocument = await loadWrapDocument();
  appDownloadManager = (await import('@lib/appDownloadManager')).default;
  registerHotReloadGuard({appImManager: {} as any});
}, 60000);

afterEach(() => {
  vi.restoreAllMocks();
});

async function pressMarkdown(id: string, size: number) {
  const doc = {_: 'document', id, file_name: 'notes.md', mime_type: 'text/markdown', size};
  const element = await wrapDocument(fileInMessage(doc));
  press.handler({type: 'click', isTrusted: true, target: element, preventDefault() {}, stopPropagation() {}});
  return doc;
}

test.each([
  ['read in the app', 512 * 1024, true],
  ['saved as any other file when it is too big to be read', 512 * 1024 + 1, false]
])('a Markdown file is %s', async(_case, size, isRead) => {
  const read = vi.spyOn(appDownloadManager, 'downloadMedia').mockImplementation(() => deferredPromise<any>());
  const save = vi.spyOn(appDownloadManager, 'downloadToDisc').mockImplementation(() => deferredPromise<any>());

  await pressMarkdown(`${size}`, size);

  expect(read).toHaveBeenCalledTimes(isRead ? 1 : 0);
  expect(save).toHaveBeenCalledTimes(isRead ? 0 : 1);
});

test('the page of a Markdown file saves the file it was made of', async() => {
  const file = new Blob(['# Notes'], {type: 'text/markdown'});
  const download = deferredPromise<any>();
  download.resolve(file);
  vi.spyOn(appDownloadManager, 'downloadMedia').mockReturnValue(download);
  const save = vi.spyOn(appDownloadManager, 'saveBlobToDisc').mockImplementation(() => {});
  const openInstantViewInAppBrowser = vi.fn();
  registerHotReloadGuard({appImManager: {}, openInstantViewInAppBrowser} as any);

  const doc = await pressMarkdown('saved', file.size);
  await vi.waitFor(() => expect(openInstantViewInAppBrowser).toHaveBeenCalledOnce());

  openInstantViewInAppBrowser.mock.lastCall![0].onDownload();
  expect(save).toHaveBeenCalledExactlyOnceWith({media: doc}, file);
});

test('a Markdown file that comes once its account is being closed opens nothing', async() => {
  const download = deferredPromise<any>();
  vi.spyOn(appDownloadManager, 'downloadMedia').mockReturnValue(download);
  const openInstantViewInAppBrowser = vi.fn();
  registerHotReloadGuard({appImManager: {}, openInstantViewInAppBrowser} as any);

  await pressMarkdown('late', 7);
  setAccountLocking(true);
  try {
    download.resolve(new Blob(['# Notes']));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(openInstantViewInAppBrowser).not.toHaveBeenCalled();
  } finally {
    setAccountLocking(false);
  }
});
