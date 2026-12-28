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
  // one more port to the worker, for the MTProto worker that comes after a lock: it is sent back as `port`
  handOutPort: (payload: void, source: MessageEventSource) => void,
  terminate: () => void,
  memoryStats: (payload: void) => ThreadMemoryStats
} & ThreadedWorkerEvents;

// More than this many bytes per worker asks for one more worker: a downloaded file's half-megabyte parts fill the pool.
const AES_BYTES_PER_WORKER = 1024 * 1024;

export class CryptoMessagePort<Master extends boolean = false> extends SuperMessagePort<CryptoEvent, CryptoEvent, Master> {
  private lastIndex: number;
  private aesBytesInFlight: number;
  public onBusy?: () => void;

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
    const listener = this.listeners['invoke']?.values().next().value;
    if(listener) {
      let result: any = listener.callback(payload);
      if(!IS_WORKER) { // * in the tab (`Modes.noWorker`) no port is in between to take the result out of its wrapper
        result = Promise.resolve(result).then((result) => {
          return result instanceof SuperMessagePort.TransferableResult ? result.value : result;
        });
      }

      return result;
    }

    const isSpread = method === 'aes-encrypt' || method === 'aes-decrypt';
    const getPort = () => this.sendPorts[isSpread && this.sendPorts.length ? this.lastIndex = (this.lastIndex + 1) % this.sendPorts.length : 0];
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
    const sent: Promise<any> = this.invoke('invoke', payload, undefined, port, getTransfer(port));
    // * the worker it went to is gone (`detachPort`): asked again of one that is there - but for a call that handed
    // * its buffers over, which has nothing left to ask with
    const promise = transfer ? sent : sent.catch((err: ApiError) => {
      if(err?.type !== 'PORT_DISCONNECTED') {
        throw err;
      }

      return this.invokeCryptoNew({method, args});
    });

    if(aesBytes) {
      this.aesBytesInFlight += aesBytes;
      if(this.aesBytesInFlight > AES_BYTES_PER_WORKER * this.sendPorts.length) {
        this.onBusy?.();
      }

      const settle = () => this.aesBytesInFlight -= aesBytes;
      sent.then(settle, settle);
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
