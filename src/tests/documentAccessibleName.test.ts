// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, describe, expect, test, vi} from 'vitest';
import '@/tests/helpers/a11yLayer';
import {fileInMessage, loadWrapDocument} from '@/tests/helpers/wrapDocumentFixture';
import I18n from '@lib/langPack';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import type {MyDocument} from '@appManagers/appDocsManager';

vi.mock('@components/wrappers/photo', () => ({default: async() => ({images: {}})}));
vi.mock('@lib/apiManagerProxy', () => ({default: {serviceMessagePort: undefined}}));
// * whether the browser can show pages sized by CSS round(), which jsdom cannot tell: as each test says
const pdfViewer = vi.hoisted(() => ({supported: true}));
vi.mock('@environment/pdfViewerSupport', () => ({
  get default() {
    return pdfViewer.supported;
  }
}));

const thumbs = [{_: 'photoSize', type: 'm', w: 90, h: 90, size: 1000}];

let wrapDocument: typeof import('@components/wrappers/document').default;

beforeAll(async() => {
  wrapDocument = await loadWrapDocument();
  installLocalStrings();
});

async function nameOf(doc: Omit<Partial<MyDocument>, 'mime_type'> & {mime_type: string}) {
  const element = await wrapDocument(fileInMessage(doc));
  document.body.append(element);
  return element.querySelector('.document-ico')!.getAttribute('aria-label');
}

describe('the button of a file in a message', () => {
  afterEach(() => {
    document.body.replaceChildren();
    pdfViewer.supported = true;
  });

  test('says it downloads a file the app does not open', async() => {
    expect(await nameOf({_: 'document', id: '1', file_name: 'archive.zip', mime_type: 'application/zip', size: 1000})).toBe(
      I18n.format('AccDescr.DownloadDocument', true, ['archive.zip'])
    );
  });

  test.each([
    ['archive.zip', 'application/zip', 'Download'],
    ['paper.pdf', 'application/pdf', 'Open']
  ])('names the action of the focused button while downloading %s and after cancellation', async(file_name, mime_type, action) => {
    const {default: downloads} = await import('@lib/appDownloadManager');
    const cancelDownload = vi.fn();
    const managers = {apiFileManager: {
      isDownloading: async() => true, downloadMedia: () => deferredPromise<Blob>(), cancelDownload
    }};
    downloads.construct(managers as any);
    const doc = {_: 'document', id: '256', file_name, mime_type, size: 32 * 1024 * 1024};
    const row = await wrapDocument(fileInMessage(doc, {managers, withTime: true, cacheContext: {downloaded: 0}}));
    document.body.append(row);
    const button = row.querySelector<HTMLButtonElement>('button.document-ico')!;
    button.focus();
    const label = button.getAttribute('aria-label');
    button.click();
    await pause(0);
    expect(cancelDownload).toHaveBeenCalledWith('document_256');
    expect(label).toBe('Cancel download of ' + file_name);
    expect(button.getAttribute('aria-label')).toBe(action + ' file ' + file_name);
    expect(document.activeElement).toBe(button);
  });

  test('distinguishes an upload from a download and restores the action for a locally available file', async() => {
    const {default: downloads} = await import('@lib/appDownloadManager');
    const upload = deferredPromise<void>();
    downloads.construct({appMessagesManager: {getUploadPromise: () => upload}} as any);
    const doc = {_: 'document', id: '-3', file_name: 'picture.jpg', mime_type: 'image/jpeg', size: 25 * 1024 * 1024};
    const row = await wrapDocument(fileInMessage(doc, {uploadingFileName: 'picture.jpg'}));
    document.body.append(row);
    const button = row.querySelector<HTMLButtonElement>('button.document-ico')!;
    expect(button.getAttribute('aria-label')).toBe('Cancel upload of picture.jpg');
    upload.resolve();
    await pause(0);
    expect(button.getAttribute('aria-label')).toBe('Download file picture.jpg');
    expect(button.querySelector('.manual')).toBeNull();
  });

  test('says it opens a Markdown file, which opens in Instant View', async() => {
    expect(await nameOf({_: 'document', id: '2', file_name: 'notes.md', mime_type: 'text/markdown', size: 1000})).toBe(
      I18n.format('AccDescr.OpenDocument', true, ['notes.md'])
    );
  });

  test('says it opens a medium the viewer plays, and downloads one it does not', async() => {
    expect(await nameOf({_: 'document', id: '3', file_name: 'clip.mp4', mime_type: 'video/mp4', size: 1000, thumbs} as any)).toBe(
      I18n.format('AccDescr.OpenDocument', true, ['clip.mp4'])
    );
    expect(await nameOf({_: 'document', id: '4', file_name: 'clip.mp4', mime_type: 'video/mp4', size: 1000})).toBe(
      I18n.format('AccDescr.DownloadDocument', true, ['clip.mp4'])
    );
  });

  test.each([
    {file_name: 'paper.pdf', size: 39 * 1024 * 1024, label: 'AccDescr.OpenDocument' as const},
    {file_name: 'scans.pdf', size: 41 * 1024 * 1024, label: 'AccDescr.DownloadDocument' as const}
  ])('says a PDF of up to 40 MB opens, in the in-app browser, and a larger one downloads: $file_name', async({file_name, size, label}) => {
    expect(await nameOf({_: 'document', id: file_name, type: 'pdf', file_name, mime_type: 'application/pdf', size})).toBe(
      I18n.format(label, true, [file_name])
    );
  });

  test('says a PDF downloads in a browser that cannot show its pages', async() => {
    pdfViewer.supported = false;
    expect(await nameOf({_: 'document', id: '7', type: 'pdf', file_name: 'paper.pdf', mime_type: 'application/pdf', size: 1000})).toBe(
      I18n.format('AccDescr.DownloadDocument', true, ['paper.pdf'])
    );
  });

  test('takes a PDF named as Markdown for a PDF', async() => {
    expect(await nameOf({_: 'document', id: '8', type: 'pdf', file_name: 'report.md', mime_type: 'application/pdf', size: 41 * 1024 * 1024})).toBe(
      I18n.format('AccDescr.DownloadDocument', true, ['report.md'])
    );
  });

  test.each(['application/PDF', 'application/pdf; charset=binary', 'application/x-pdf'])('takes a PDF sent as %s for one', async(mime_type) => {
    expect(await nameOf({_: 'document', id: mime_type, file_name: 'report.pdf', mime_type, size: 1000})).toBe(
      I18n.format('AccDescr.OpenDocument', true, ['report.pdf'])
    );
  });

  test('takes a file named .pdf whose type is blank for a PDF', async() => {
    expect(await nameOf({_: 'document', id: 'blank', file_name: 'report.pdf', mime_type: ' ', size: 1000})).toBe(
      I18n.format('AccDescr.OpenDocument', true, ['report.pdf'])
    );
  });

  test.each([
    {file_name: 'report.pdf', label: 'AccDescr.OpenDocument' as const},
    {file_name: 'report.bin', label: 'AccDescr.DownloadDocument' as const}
  ])('takes a file of no particular type by its name: $file_name', async({file_name, label}) => {
    expect(await nameOf({_: 'document', id: file_name, file_name, mime_type: 'application/octet-stream', size: 1000})).toBe(
      I18n.format(label, true, [file_name])
    );
  });
});
