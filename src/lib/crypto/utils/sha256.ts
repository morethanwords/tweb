import convertToUint8Array from '@helpers/bytes/convertToUint8Array';
import subtle from '@lib/crypto/subtle';

export default function sha256(bytes: Parameters<typeof convertToUint8Array>[0]) {
  return subtle.digest('SHA-256', convertToUint8Array(bytes) as BufferSource).then((b) => {
    return new Uint8Array(b);
  });
}
