import {afterEach, beforeAll, describe, expect, test, vi} from 'vitest';
import {fileInMessage, loadWrapDocument} from '@/tests/helpers/wrapDocumentFixture';
import type {MyDocument} from '@appManagers/appDocsManager';

/*
 * A file in a message is drawn whatever its name: a tab, a line break or a space in what follows its last dot
 * is still a name, and the message is shown with the file in it.
 */

vi.mock('@components/wrappers/photo', () => ({default: async() => ({images: {}})}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let wrapDocument: typeof import('@components/wrappers/document').default;

beforeAll(async() => {
  wrapDocument = await loadWrapDocument();
});

async function draw(file_name: string) {
  const doc = {_: 'document', id: '1', file_name, mime_type: 'application/octet-stream', size: 1000} as MyDocument;
  return wrapDocument(fileInMessage(doc)).then((element) => element, (err: Error) => err);
}

describe('a file whose name has white space after its last dot', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  test.each([
    ['a space', 'report.pd f', 'pd'],
    ['a tab', 'report.pd\tf', 'pd'],
    ['a line break', 'report.pdf\nx', 'pdf'],
    ['a carriage return', 'report.pdf\rx', 'pdf'],
    ['a form feed', 'report.pdf\fx', 'pdf']
  ])('is drawn with %s in it', async(_, fileName, extension) => {
    const drawn = await draw(fileName);
    expect(drawn).toBeInstanceOf(HTMLElement);
    expect((drawn as HTMLElement).classList.contains(`ext-${extension}`)).toBe(true);
  });
});
