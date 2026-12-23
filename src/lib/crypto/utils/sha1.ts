import convertToUint8Array from '@helpers/bytes/convertToUint8Array';
import subtle from '@lib/crypto/subtle';

export default function sha1(bytes: Parameters<typeof convertToUint8Array>[0]) {
  return subtle.digest('SHA-1', convertToUint8Array(bytes) as BufferSource).then((b) => {
    return new Uint8Array(b);
  });
}
