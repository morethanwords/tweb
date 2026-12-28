// @vitest-environment ./src/tests/domEnv.ts
import makeUploadFileManager from '@/tests/helpers/uploadFileManager';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import withTimeout from '@helpers/schedulers/withTimeout';
import noop from '@helpers/noop';

function makeManager() {
  const {manager} = makeUploadFileManager();
  (manager as any).downloadRequest = vi.fn(({cb}: {cb: () => Promise<unknown>}) => cb());
  return manager;
}

function settled(promise: Promise<unknown>) {
  return withTimeout(promise.then((value) => ({resolved: value}), (error) => ({rejected: error})), 200, 'pending');
}

describe('ApiFileManager.upload', () => {
  it('refuses a file of no bytes instead of never ending', async() => {
    const manager = makeManager();
    const result = await settled(manager.upload({file: new File([], 'empty.txt')}));
    expect(result).toMatchObject({rejected: {type: 'FILE_EMPTY'}});
    expect((manager as any).apiManager.invokeApi).not.toHaveBeenCalled();
  });

  it('uploads a file that has bytes', async() => {
    const manager = makeManager();
    const result = await settled(manager.upload({file: new File(['text'], 'text.txt')}));
    expect(result).toMatchObject({resolved: {_: 'inputFile', parts: 1}});
  });

  it('of a file changed on disk meanwhile, ends in an error that has a type', async() => {
    const file = new File(['text'], 'text.txt');
    file.slice = () => {
      throw new DOMException('changed on disk', 'NotReadableError');
    };
    expect(await settled(makeManager().upload({file}))).toMatchObject({rejected: {type: 'UNKNOWN'}});
  });

  it('called off, leaves nothing unhandled behind it', async() => {
    const manager = makeManager();
    const unhandled = await collectUnhandledRejections(async() => {
      const upload = manager.upload({file: new File(['text'], 'text.txt')});
      upload.catch(noop);
      upload.cancel!();
      expect(await settled(upload)).toMatchObject({rejected: {type: 'UPLOAD_CANCELED'}});
    });

    expect(unhandled).toEqual([]);
  });
});
