import {CryptoMethods} from '@lib/crypto/crypto_methods';
import SuperMessagePort from '@lib/superMessagePort';
import {MOUNT_CLASS_TO} from '@config/debug';
import {IS_WORKER} from '@helpers/context';
import type {ThreadedWorkerEvents} from '@lib/mainWorker/mainMessagePort';
import type {ThreadMemoryStats} from '@lib/debug/memoryStats';
import {toLocalDataKeyBytes, type EncryptLocalDataArgs} from '@lib/crypto/utils/aesLocal';


type CryptoEvent = {
  invoke: <T extends keyof CryptoMethods>(payload: {method: T, args: Parameters<CryptoMethods[T]>}) =>
    SuperMessagePort.TransferableResultValue<ReturnType<CryptoMethods[T]>>,
  port: (payload: void, source: MessageEventSource, event: MessageEvent) => void,
  terminate: () => void,
  memoryStats: (payload: void) => ThreadMemoryStats // see @lib/debug/memoryStats
} & ThreadedWorkerEvents;

// * More than this many bytes waiting per worker to be encrypted or decrypted asks for one more worker
// * (`onBusy`): a downloaded file's parts, half a megabyte each, are what fills the pool; the messages of
// * an ordinary session, small, never do.
const AES_BYTES_PER_WORKER = 1024 * 1024;

export class CryptoMessagePort<Master extends boolean = false> extends SuperMessagePort<CryptoEvent, CryptoEvent, Master> {
  private lastIndex: number;
  private aesBytesInFlight: number;
  /** The workers have more to do than `AES_BYTES_PER_WORKER` each: the only work spread over them. */
  public onBusy: () => void;

  constructor() {
    super('CRYPTO');
    this.lastIndex = -1;
    this.aesBytesInFlight = 0;
  }

  // TODO: Transfer transferables on result tasks?
  public invokeCryptoNew<T extends keyof CryptoMethods>({method, args, transfer}: {
    method: T,
    args: Parameters<CryptoMethods[T]>,
    transfer?: Transferable[]
  }): Promise<Awaited<SuperMessagePort.TransferableResultValue<ReturnType<CryptoMethods[T]>>>> {
    const payload = {method, args};
    const listeners = this.listeners['invoke'];
    if(listeners?.size) { // already in worker
      // try {
      let result: any = listeners.values().next().value.callback(payload);
      if(!IS_WORKER) { // * in the tab (`Modes.noWorker`) no port is in between to take the result out of its wrapper
        result = Promise.resolve(result).then((result) => {
          return result instanceof SuperMessagePort.TransferableResult ? result.value : result;
        });
      }

      return result;
      // } catch(err) {
      //   return Promise.reject(err);
      // }
    }

    const isSpread = method === 'aes-encrypt' || method === 'aes-decrypt';
    const getPort = () => this.sendPorts[isSpread ? this.lastIndex = (this.lastIndex + 1) % this.sendPorts.length : 0];
    // * with no port there (the service worker's, handed over again) the call waits for the next one, and is asked again
    // * should that one go unanswered - which a call that hands its buffers over cannot be: they are copied then
    const getTransfer = (port: unknown) => port ? transfer : undefined;

    // * the local data key goes over as its bytes: see `LocalDataKey`. The port is the one there once they are: one let
    // * go of in the while (the service worker's, handed over again) would keep the call for good
    const keyArgs = (method === 'aes-local-encrypt' || method === 'aes-local-decrypt') && args[0] as EncryptLocalDataArgs;
    if(keyArgs && !ArrayBuffer.isView(keyArgs.key)) {
      return toLocalDataKeyBytes(keyArgs.key).then((key) => {
        // @ts-ignore
        const port = getPort();
        return this.invoke('invoke', {method, args: [{...keyArgs, key}]}, undefined, port, getTransfer(port));
      }) as Promise<any>;
    }

    const port = getPort();

    // * read before the call: a transferred buffer is empty after it
    const aesBytes = isSpread && this.onBusy ? (args[0] as Uint8Array)?.byteLength || 0 : 0;
    // @ts-ignore
    const promise: Promise<any> = this.invoke('invoke', payload, undefined, port, getTransfer(port));
    if(aesBytes) {
      this.aesBytesInFlight += aesBytes;
      if(this.aesBytesInFlight > AES_BYTES_PER_WORKER * this.sendPorts.length) {
        this.onBusy();
      }

      const settle = () => this.aesBytesInFlight -= aesBytes;
      promise.then(settle, settle);
    }

    return promise;
  }

  public invokeCrypto<T extends keyof CryptoMethods>(method: T, ...args: Parameters<CryptoMethods[T]>) {
    return this.invokeCryptoNew({method, args});
  }

  public sendToOnePort(port: MessagePort) {
    this.invokeVoid('port', undefined, this.sendPorts[0], [port]);
  }
}

const cryptoMessagePort = new CryptoMessagePort<false>();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.cryptoMessagePort = cryptoMessagePort);
export default cryptoMessagePort;
