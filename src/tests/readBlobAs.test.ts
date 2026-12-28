import readBlobAs from '@helpers/blob/readBlobAs';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('a file that can no longer be read is an error, not an empty answer', async() => {
  const error = new DOMException('changed on disk', 'NotReadableError');
  vi.stubGlobal('FileReader', class extends EventTarget {
    public error = error;
    public result: null = null;
    public readAsArrayBuffer() {
      queueMicrotask(() => this.dispatchEvent(new Event('loadend')));
    }
  });

  await expect(readBlobAs(new Blob(['x']), 'readAsArrayBuffer')).rejects.toBe(error);
});
