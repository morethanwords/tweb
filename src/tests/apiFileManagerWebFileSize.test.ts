import pause from '@helpers/schedulers/pause';
import readBlobAsUint8Array from '@helpers/blob/readBlobAsUint8Array';
import getWebDocumentDownloadOptions from '@appManagers/utils/webDocs/getWebDocumentDownloadOptions';
import makeDownloadingFileManager from '@/tests/helpers/downloadingFileManager';
import type {WebDocument} from '@layer';

/*
 * A web file (an invoice's photo, an inline result's picture) comes with the size whoever gave its URL said it has.
 * Its parts are asked for by that size, and once the file is whole - its end came sooner - no more of them are.
 */

function fileBytes(size: number) {
  return Uint8Array.from({length: size}, (_, i) => (i * 7) & 0xff);
}

async function downloadWebFile(actual: number, declared: number) {
  const file = fileBytes(actual);
  let whole = false;
  const asked: {offset: number, afterWhole: boolean}[] = [];

  const manager = makeDownloadingFileManager({
    webFileDcId: 4,
    apiManager: {
      invokeApi: async(method: string, {offset, limit}: {offset: number, limit: number}) => {
        asked.push({offset, afterWhole: whole});
        await pause(0);
        // * nothing past the end of the file
        return {_: 'upload.webFile', size: 0, mime_type: 'image/jpeg', file_type: {_: 'storage.fileJpeg'}, mtime: 0, bytes: file.slice(offset, offset + limit)};
      }
    }
  });

  const webDocument: WebDocument.webDocument = {
    _: 'webDocument', url: 'https://bot.example/coffee.jpg', access_hash: '1', size: declared, mime_type: 'image/jpeg',
    attributes: [{_: 'documentAttributeImageSize', w: 100, h: 100}]
  };

  const blob = await manager.download(getWebDocumentDownloadOptions(webDocument));
  whole = true;
  // * what waited in the queue has had its turn
  await pause(50);

  return {bytes: await readBlobAsUint8Array(blob), file, asked};
}

describe('a web file said to be larger than it is', () => {
  test('is given whole, and nothing more is asked for once it is', async() => {
    const {bytes, file, asked} = await downloadWebFile(5000, 20 * 1024 * 1024);
    expect(Array.from(bytes)).toEqual(Array.from(file));
    expect(asked.filter(({afterWhole}) => afterWhole)).toEqual([]);
  });

  test('of its true size is asked for part by part, as before', async() => {
    const {bytes, file, asked} = await downloadWebFile(200 * 1024, 200 * 1024);
    expect(Array.from(bytes)).toEqual(Array.from(file));
    expect(asked.map(({offset}) => offset)).toEqual([0, 65536, 131072, 196608]);
  });
});
