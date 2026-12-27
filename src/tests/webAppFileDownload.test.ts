// @vitest-environment ./src/tests/domEnv.ts
import readBlobAsUint8Array from '@helpers/blob/readBlobAsUint8Array';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';
import makeDownloadingFileManager, {fileBytes} from '@/tests/helpers/downloadingFileManager';

const SOURCE = fileBytes(1.2 * 1024 * 1024 | 0);

function download(fetchMock: (url: string, init: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(fetchMock));
  onTestFinished(() => void vi.unstubAllGlobals());
  return makeDownloadingFileManager().download({
    dcId: 2,
    location: {_: 'inputWebFileLocation', url: 'web-app-ext:https://bot.example/report.csv', access_hash: ''},
    size: 0,
    mimeType: 'text/csv' as MTMimeType,
    noCache: true
  });
}

describe('a file a Mini App offers', () => {
  it('is saved once whole when its server knows no ranges', async() => {
    const blob = await download(async() => new Response(SOURCE, {status: 200, headers: {'content-length': '' + SOURCE.length}}));
    expect(compareUint8Arrays(await readBlobAsUint8Array(blob), SOURCE)).toBe(true);
  });

  it.each([200, 206])('is saved with nothing after its end when it is small (HTTP %s)', async(status) => {
    const small = SOURCE.slice(0, 1000);
    const headers: Record<string, string> = status === 206 ? {'content-range': 'bytes 0-999/1000'} : {};
    const blob = await download(async() => new Response(small, {status, headers}));
    expect(blob.size).toBe(1000);
  });

  it('is saved whole when its server gives ranges', async() => {
    const blob = await download(async(_url, init) => {
      const [from, to] = (init.headers as any).Range.slice('bytes='.length).split('-').map(Number);
      const part = SOURCE.slice(from, to + 1);
      return new Response(part, {status: 206, headers: {'content-range': `bytes ${from}-${from + part.length - 1}/${SOURCE.length}`}});
    });
    expect(compareUint8Arrays(await readBlobAsUint8Array(blob), SOURCE)).toBe(true);
    // the bot may have made another file under the same address
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => init!.cache === 'no-store')).toBe(true);
  });

  it('is not one with the whole file written into its middle', async() => {
    await expect(download(async(_url, init) => {
      const from = +(init.headers as any).Range.slice('bytes='.length).split('-')[0];
      if(from) return new Response(SOURCE, {status: 200});
      return new Response(SOURCE.slice(0, 512 * 1024), {status: 206, headers: {'content-range': `bytes 0-524287/${SOURCE.length}`}});
    })).rejects.toBeTruthy();
  });

  it('is not the error page of its server', async() => {
    await expect(download(async() => new Response('Not found', {status: 404}))).rejects.toBeTruthy();
  });
});
