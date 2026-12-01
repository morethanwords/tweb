import getFilesFromEvent from '@helpers/files/getFilesFromEvent';

class FakeDragEvent {
  dataTransfer: any;
  constructor(items: any[]) {
    this.dataTransfer = {items, files: []};
  }
}
class FakeDataTransferItem {}

// * a file entry whose read ends after `delay` ms
function fileItem(name: string, delay: number) {
  const file = new File(['x'], name);
  const entry = {
    isDirectory: false,
    file: (resolve: (file: File) => void) => setTimeout(() => resolve(file), delay)
  };
  return {kind: 'file', webkitGetAsEntry: () => entry, getAsFile: (): File => null};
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
});
