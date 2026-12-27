export default function readBlobAs(blob: Blob, method: 'readAsText'): Promise<string>;
export default function readBlobAs(blob: Blob, method: 'readAsDataURL'): Promise<string>;
export default function readBlobAs(blob: Blob, method: 'readAsArrayBuffer'): Promise<ArrayBuffer>;
export default function readBlobAs(blob: Blob, method: 'readAsArrayBuffer' | 'readAsText' | 'readAsDataURL'): Promise<any> {
  return new Promise<any>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('loadend', (e) => {
      const {error, result} = e.target ?? reader;
      if(error) reject(error);
      else resolve(result);
    });
    reader[method](blob);
  });
}
