import randomize from '@helpers/array/randomize';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import {Codec} from '@lib/mtproto/transports/codec';

// @cryptography/aes does not work with arrays whose length is not a multiple of 4, so intermediate is used instead of abridged
export default class Obfuscation {
  private id: number;
  private idPromise: Promise<Obfuscation['id']>;
  private process: (data: Uint8Array, operation: 'encrypt' | 'decrypt') => ReturnType<Obfuscation['_process']>;

  public async init(codec: Codec) {
    if(this.idPromise !== undefined) {
      this.release();
    }

    const initPayload = new Uint8Array(64);
    randomize(initPayload);

    while(true) {
      const val = (initPayload[3] << 24) | (initPayload[2] << 16) | (initPayload[1] << 8) | initPayload[0];
      const val2 = (initPayload[7] << 24) | (initPayload[6] << 16) | (initPayload[5] << 8) | initPayload[4];
      if(initPayload[0] !== 0xef &&
          val !== 0x44414548 &&
          val !== 0x54534f50 &&
          val !== 0x20544547 &&
          val !== 0x4954504f &&
          val !== 0xeeeeeeee &&
          val !== 0xdddddddd &&
          val2 !== 0x00000000) {
        break;
      }
      randomize(initPayload);
    }

    const reversedPayload = initPayload.slice().reverse();

    const encKey = initPayload.slice(8, 40);
    const encIv = initPayload.slice(40, 56);
    const decKey = reversedPayload.slice(8, 40);
    const decIv = reversedPayload.slice(40, 56);

    const idPromise = this.idPromise = cryptoMessagePort.invokeCrypto('aes-ctr-prepare', {
      encKey,
      encIv,
      decKey,
      decIv
    });

    this.process = async(data, operation) => {
      await idPromise;
      return this._process(data, operation);
    };

    this.id = await idPromise;

    this.process = this._process;

    initPayload.set(codec.obfuscateTag, 56);
    const encrypted = await this.encode(initPayload.slice());

    initPayload.set(encrypted.slice(56, 64), 56);

    return initPayload;
  }

  private _process = (data: Uint8Array, operation: 'encrypt' | 'decrypt') => {
    return cryptoMessagePort.invokeCryptoNew({
      method: 'aes-ctr-process',
      args: [{id: this.id, data, operation}],
      transfer: [data.buffer]
    }) as Promise<Uint8Array>;
  };

  public encode(payload: Uint8Array) {
    return this.process(payload, 'encrypt');
  }

  public decode(payload: Uint8Array) {
    return this.process(payload, 'decrypt');
  }

  public async release() {
    const idPromise = this.idPromise;
    if(idPromise === undefined) {
      return;
    }

    this.id = undefined;
    this.idPromise = undefined;

    const id = await idPromise;
    cryptoMessagePort.invokeCrypto('aes-ctr-destroy', id);
  }

  public destroy() {
    this.release();
  }
}
