// @vitest-environment ./src/tests/domEnv.ts
import {fileInMessage, loadWrapDocument} from '@/tests/helpers/wrapDocumentFixture';
import deferredPromise from '@helpers/cancellablePromise';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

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

test.each([
  ['read in the app', 512 * 1024, true],
  ['saved as any other file when it is too big to be read', 512 * 1024 + 1, false]
])('a Markdown file is %s', async(_case, size, isRead) => {
  const read = vi.spyOn(appDownloadManager, 'downloadMedia').mockImplementation(() => deferredPromise<any>());
  const save = vi.spyOn(appDownloadManager, 'downloadToDisc').mockImplementation(() => deferredPromise<any>());

  const element = await wrapDocument(fileInMessage({_: 'document', id: `${size}`, file_name: 'notes.md', mime_type: 'text/markdown', size}));
  press.handler({type: 'click', isTrusted: true, target: element, preventDefault() {}, stopPropagation() {}});

  expect(read).toHaveBeenCalledTimes(isRead ? 1 : 0);
  expect(save).toHaveBeenCalledTimes(isRead ? 0 : 1);
});
