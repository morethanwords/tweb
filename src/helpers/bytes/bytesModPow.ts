import {bigIntFromBytesNative, bigIntToBytesNative, modPowNative} from '@lib/crypto/utils/bigIntNative';

// * big-endian unsigned bytes in, the fewest bytes that hold the result out; on the engine's BigInt
export default function bytesModPow(bytes: number[] | Uint8Array, exp: number[] | Uint8Array, mod: number[] | Uint8Array) {
  return bigIntToBytesNative(modPowNative(bigIntFromBytesNative(bytes), exp, bigIntFromBytesNative(mod)));
}
