// @vitest-environment ./src/tests/domEnv.ts
import getFilesFromEvent from '@helpers/files/getFilesFromEvent';

class FakeDragEvent {
  dataTransfer: any;
  constructor(items: any[]) {
    this.dataTransfer = {items, files: []};
  }
}
class FakeDataTransferItem {}

function fileItem(name: string, delay: number) {
  const file = new File(['x'], name);
  const entry = {
    isDirectory: false,
    file: (resolve: (file: File) => void) => setTimeout(() => resolve(file), delay)
  };
  return {kind: 'file', webkitGetAsEntry: () => entry, getAsFile: (): File | null => null};
}

describe('getFilesFromEvent order', () => {
  beforeAll(() => {
    (globalThis as any).DragEvent = FakeDragEvent;
    (globalThis as any).DataTransferItem = FakeDataTransferItem;
  });

  it('returns the files in the order they were dropped, whichever read ends first', async() => {
    const event = new FakeDragEvent([fileItem('a', 30), fileItem('b', 20), fileItem('c', 1)]);
    const files = await getFilesFromEvent(event as any);
    expect(files.map((file) => file.name)).toEqual(['a', 'b', 'c']);
  });

  function folderItem(batches: (string[] | Error)[]) {
    const left = batches.slice();
    const entry = {
      isDirectory: true,
      createReader: () => ({
        readEntries: (resolve: (entries: any[]) => void, reject?: (error: Error) => void) => {
          const batch = left.shift() ?? [];
          if(batch instanceof Error) reject?.(batch);
          else resolve(batch.map((name) => fileItem(name, 0).webkitGetAsEntry()));
        }
      })
    };
    return {kind: 'file', webkitGetAsEntry: () => entry, getAsFile: (): File | null => null};
  }

  it('takes a whole folder, which the browser gives in batches', async() => {
    const event = new FakeDragEvent([folderItem([['a', 'b'], ['c']])]);
    const files = await getFilesFromEvent(event as any);
    expect(files.map((file) => file.name)).toEqual(['a', 'b', 'c']);
  });

  it('gives the other files when a folder cannot be read', async() => {
    const event = new FakeDragEvent([folderItem([new Error('NotReadableError')]), fileItem('d', 0)]);
    const files = await getFilesFromEvent(event as any);
    expect(files.map((file) => file.name)).toEqual(['d']);
  });
});
