/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type MTTransport from '@lib/mtproto/transports/transport';
import type {TimeManager} from '@lib/mtproto/timeManager';
import type {DcConfigurator, TransportType} from '@lib/mtproto/dcConfigurator';
import transportController from '@lib/mtproto/transports/controller';
import {TLSerialization, TLDeserialization} from '@lib/mtproto/tl_utils';
import rsaKeysManager from '@lib/mtproto/rsaKeysManager';
import CryptoWorker from '@lib/crypto/cryptoMessagePort';
import {logger} from '@lib/logger';
import DEBUG from '@config/debug';
import {DcId, Modify} from '@types';
import addPadding from '@helpers/bytes/addPadding';
import bytesCmp from '@helpers/bytes/bytesCmp';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import bytesToHex from '@helpers/bytes/bytesToHex';
import bytesXor from '@helpers/bytes/bytesXor';
import {bigIntFromBytes} from '@helpers/bigInt/bigIntConversion';
import bigInt from 'big-integer';
import Modes from '@config/modes';
import {randomBytes} from '@helpers/random';
import {MTAuthKey} from '@lib/mtproto/authKey';
import safeAssign from '@helpers/object/safeAssign';
import getTransportError from '@lib/mtproto/transports/getTransportError';
import withTimeout from '@helpers/schedulers/withTimeout';
import noop from '@helpers/noop';
import {PREPARED_TEMP_GRACE, TEMP_AUTH_KEY_EXPIRES_IN} from '@lib/mtproto/tempAuthKeys';
import {KNOWN_DH_PRIME_HEX as DH_PRIME_HEX} from '@lib/crypto/dhPrime';

// * how long a handshake on a connection of its own (a permanent key made anew, a temporary key made beside a new
// * permanent one) waits for the server
const OWN_CONNECTION_TIMEOUT = 30e3;

// * the only DH group the server may use, with g = 3
const DH_G = 3;

type ClientDh = {b: Uint8Array, gB: Promise<Uint8Array>};

type AuthOptions = {
  dcId: number,
  nonce?: Uint8Array,
  temp: boolean,
  media: boolean,

  serverNonce?: Uint8Array,
  pq?: Uint8Array,
  fingerprints?: string[],
  publicKey?: {
    modulus: string,
    exponent: string,
    fingerprint: string
  },

  // good
  p?: Uint8Array,
  q?: Uint8Array,

  newNonce?: Uint8Array,

  retry?: number,

  b?: Uint8Array,
  // * b and g^b made while the server answers req_DH_params, for the one group it may answer with
  clientDh?: ClientDh,
  gA?: Uint8Array,
  dhPrime?: Uint8Array,

  tmpAesKey?: Uint8Array,
  tmpAesIv?: Uint8Array,

  authKey?: MTAuthKey,
  serverSalt?: Uint8Array,

  localTime?: number,
  serverTime?: any,

  transport?: MTTransport,
  expiresIn?: number,
  expiresAt?: number
};

type ResPQ = {
  _: 'resPQ';
  nonce: Uint8Array;
  pq: Uint8Array;
  server_nonce: Uint8Array;
  server_public_key_fingerprints: string[];
};

type P_Q_inner_data = {
  _: 'p_q_inner_data_dc';
  pq: Uint8Array;
  p: Uint8Array;
  q: Uint8Array;
  nonce: Uint8Array;
  server_nonce: Uint8Array;
  new_nonce: Uint8Array;
  dc: number;
};

type P_Q_inner_data_temp_dc = Modify<P_Q_inner_data, {
  _: 'p_q_inner_data_temp_dc',
  expires_in: number
}>;

type req_DH_params = {
  nonce: Uint8Array;
  server_nonce: Uint8Array;
  p: Uint8Array;
  q: Uint8Array;
  public_key_fingerprint: string;
  encrypted_data: Uint8Array;
};

export class Authorizer {
  private cached: {
    [dcId: DcId]: Promise<AuthOptions>
  };

  private preparedTemp: {
    [dcId: string]: Promise<AuthOptions>
  };

  private transportType: TransportType;

  private getTransportTypePromise: Promise<void>;

  private log: ReturnType<typeof logger>;
  private timeManager: TimeManager;
  private dcConfigurator: DcConfigurator;

  constructor(options: {
    timeManager: TimeManager,
    dcConfigurator: DcConfigurator
  }) {
    safeAssign(this, options);
    this.log = logger('AUTHORIZER');
    this.cached = {};
    this.preparedTemp = {};
  }

  private sendPlainRequest(transport: MTTransport, requestArray: Uint8Array) {
    const requestLength = requestArray.byteLength;

    const header = new TLSerialization();
    header.storeLongP(0, 0, 'auth_key_id');
    header.storeLong(this.timeManager.generateId(), 'msg_id');
    header.storeInt(requestLength, 'request_length');

    const headerArray = header.getBytes(true) as Uint8Array;
    const resultArray = new Uint8Array(headerArray.byteLength + requestLength);
    resultArray.set(headerArray);
    resultArray.set(requestArray, headerArray.length);

    const baseError = {
      code: 406,
      type: 'NETWORK_BAD_RESPONSE'
    };

    if(DEBUG) {
      this.log('mtpSendPlainRequest: creating requestPromise');
    }

    const promise = transport.send(resultArray) as any as Promise<Uint8Array>;
    return promise.then((result) => {
      if(DEBUG) {
        this.log('mtpSendPlainRequest: in good sector', result);
      }

      if(!result || !result.byteLength) {
        throw baseError;
      }

      try {
        const errorCode = getTransportError(result);
        if(errorCode !== undefined) {
          this.log.error('mtpSendPlainRequest: wrong response, error code:', errorCode);
          throw errorCode;
        }

        const deserializer = new TLDeserialization<MTLong>(result, {mtproto: true, plain: true});

        const auth_key_id = deserializer.fetchLong('auth_key_id');
        if(auth_key_id !== '0') this.log.error('auth_key_id !== 0', auth_key_id);

        const msg_id = deserializer.fetchLong('msg_id');
        if(msg_id === '0') this.log.error('msg_id === 0', msg_id);

        const msg_len = deserializer.fetchInt('msg_len');
        if(!msg_len) this.log.error('no msg_len', msg_len);

        return deserializer;
      } catch(e) {
        this.log.error('mtpSendPlainRequest: deserialization went bad', e);
        const error = Object.assign(baseError, {originalError: e});
        throw error;
      }
    }, (error) => {
      if(!error.message && !error.type) {
        error = Object.assign(baseError, {
          originalError: error
        });
      }

      throw error;
    });
  }

  private async sendReqPQ(auth: AuthOptions) {
    auth.nonce = randomBytes(16);
    const request = new TLSerialization({mtproto: true});

    request.storeMethod('req_pq_multi', {nonce: auth.nonce});

    if(DEBUG) {
      this.log('Send req_pq', bytesToHex(auth.nonce));
    }

    let deserializer: Awaited<ReturnType<Authorizer['sendPlainRequest']>>;
    try {
      const promise = this.sendPlainRequest(auth.transport, request.getBytes(true));
      rsaKeysManager.prepare();
      deserializer = await promise;
    } catch(error) {
      this.log.error('req_pq error', (error as Error).message);
      throw error;
    }

    const response: ResPQ = deserializer.fetchObject('ResPQ');

    if(response._ !== 'resPQ') {
      throw new Error('[MT] resPQ response invalid: ' + response._);
    }

    if(!bytesCmp(auth.nonce, response.nonce)) {
      this.log.error(auth.nonce, response.nonce);
      throw new Error('[MT] resPQ nonce mismatch');
    }

    auth.serverNonce = response.server_nonce; // need
    auth.pq = response.pq;
    auth.fingerprints = response.server_public_key_fingerprints;

    // pq is an unauthenticated TL `bytes` field of the plaintext resPQ, and fetchBytes
    // caps nothing. It goes straight into unbounded Brent-Pollard factorization, so an
    // oversized or degenerate value wedges the crypto worker — which also carries all
    // transport obfuscation — for the lifetime of the shared worker. tdlib's
    // handle_res_pq applies the same 8-byte limit.
    if(!auth.pq?.length || auth.pq.length > 8) {
      throw new Error('[MT] resPQ pq has invalid length: ' + auth.pq?.length);
    }

    // 0 and 1 have no factorization and spin the rho loop forever
    if(auth.pq.every((byte, i) => i === auth.pq.length - 1 ? byte <= 1 : byte === 0)) {
      throw new Error('[MT] resPQ pq is degenerate');
    }

    if(DEBUG) {
      this.log('Got ResPQ', bytesToHex(auth.serverNonce), bytesToHex(auth.pq), auth.fingerprints);
    }

    const publicKey = await rsaKeysManager.select(auth.fingerprints);
    if(!publicKey) {
      throw new Error('[MT] No public key found');
    }

    auth.publicKey = publicKey;

    if(DEBUG) {
      this.log('PQ factorization start', auth.pq);
    }

    // let pAndQ: Awaited<ReturnType<typeof CryptoWorker['factorize']>>;
    try {
      var pAndQ = await CryptoWorker.invokeCrypto('factorize', auth.pq);
    } catch(error) {
      this.log.error('worker error factorize', error);
      throw error;
    }

    auth.p = pAndQ[0];
    auth.q = pAndQ[1];

    if(DEBUG) {
      this.log('PQ factorization done', pAndQ);
    }

    return this.sendReqDhParams(auth);
  }

  private async sendReqDhParams(auth: AuthOptions): Promise<AuthOptions> {
    auth.newNonce = randomBytes(32);

    const p_q_inner_data_dc: P_Q_inner_data | P_Q_inner_data_temp_dc = {
      _: 'p_q_inner_data_dc',
      pq: auth.pq,
      p: auth.p,
      q: auth.q,
      nonce: auth.nonce,
      server_nonce: auth.serverNonce,
      new_nonce: auth.newNonce,
      dc: (auth.dcId + (Modes.test ? 10000 : 0)) * (auth.media ? -1 : 1)
    };

    const maxBytesLength = 144 + (auth.temp ? 4 : 0);
    if(auth.temp) {
      (p_q_inner_data_dc as any)._ = 'p_q_inner_data_temp_dc';
      (p_q_inner_data_dc as any).expires_in = auth.expiresIn;
    }

    const pQInnerDataSerialization = new TLSerialization({mtproto: true});
    pQInnerDataSerialization.storeObject(p_q_inner_data_dc, 'P_Q_inner_data', 'DECRYPTED_DATA');

    const data = pQInnerDataSerialization.getBytes(true);
    if(data.length > maxBytesLength) {
      throw 'DH_params: data is more than 144 bytes!';
    }

    const dataWithPadding = addPadding(data, 192, false, true, false);
    const dataPadReversed = dataWithPadding.slice().reverse();

    const getKeyAesEncrypted = async() => {
      for(;;) {
        const tempKey = randomBytes(32);
        const dataWithHash = dataPadReversed.concat(await CryptoWorker.invokeCrypto('sha256', tempKey.concat(dataWithPadding)));
        if(dataWithHash.length !== 224) {
          throw 'DH_params: dataWithHash !== 224 bytes!';
        }

        const aesEncrypted = await CryptoWorker.invokeCrypto('aes-encrypt', dataWithHash, tempKey, new Uint8Array([0]));
        const tempKeyXor = bytesXor(tempKey, await CryptoWorker.invokeCrypto('sha256', aesEncrypted));
        const keyAesEncrypted = tempKeyXor.concat(aesEncrypted);

        const keyAesEncryptedBigInt = bigIntFromBytes(keyAesEncrypted);
        const publicKeyModulusBigInt = bigInt(auth.publicKey.modulus, 16);

        if(keyAesEncryptedBigInt.compare(publicKeyModulusBigInt) === -1) {
          return keyAesEncrypted;
        }
      }
    };

    const keyAesEncrypted = await getKeyAesEncrypted();
    const encryptedData = addPadding(await CryptoWorker.invokeCrypto('rsa-encrypt', keyAesEncrypted, auth.publicKey), 256, true, true, true);

    const req_DH_params: req_DH_params = {
      nonce: auth.nonce,
      server_nonce: auth.serverNonce,
      p: auth.p,
      q: auth.q,
      public_key_fingerprint: auth.publicKey.fingerprint,
      encrypted_data: encryptedData
    };

    const request = new TLSerialization({mtproto: true});
    request.storeMethod('req_DH_params', req_DH_params);

    const requestBytes = request.getBytes(true);

    if(DEBUG) {
      this.log('Send req_DH_params', req_DH_params/* , requestBytes.hex */);
    }

    let deserializer: Awaited<ReturnType<Authorizer['sendPlainRequest']>>;
    try {
      const promise = this.sendPlainRequest(auth.transport, requestBytes);
      auth.clientDh = this.makeClientDh();
      deserializer = await promise;
    } catch(error) {
      this.log.error('Send req_DH_params FAIL!', error);
      throw error;
    }

    const response = deserializer.fetchObject('Server_DH_Params', 'RESPONSE');

    if(DEBUG) {
      this.log('Sent req_DH_params, response:', response);
    }

    if(response._ !== 'server_DH_params_fail' && response._ !== 'server_DH_params_ok') {
      throw new Error('[MT] Server_DH_Params response invalid: ' + response._);
    }

    if(!bytesCmp(auth.nonce, response.nonce)) {
      throw new Error('[MT] Server_DH_Params nonce mismatch');
    }

    if(!bytesCmp(auth.serverNonce, response.server_nonce)) {
      throw new Error('[MT] Server_DH_Params server_nonce mismatch');
    }

    if(response._ === 'server_DH_params_fail') {
      const newNonceHash = (await CryptoWorker.invokeCrypto('sha1', auth.newNonce)).slice(-16);
      if(!bytesCmp(newNonceHash, response.new_nonce_hash)) {
        throw new Error('[MT] server_DH_params_fail new_nonce_hash mismatch');
      }

      throw new Error('[MT] server_DH_params_fail');
    }

    // fill auth object
    try {
      await this.decryptServerDhDataAnswer(auth, response.encrypted_answer);
    } catch(e) {
      this.log.error('mtpDecryptServerDhDataAnswer FAILED!', e);
      throw e;
    }

    // console.log(dT(), 'mtpSendReqDhParams: executing mtpSendSetClientDhParams...');

    return this.sendSetClientDhParams(auth);
  }

  private async decryptServerDhDataAnswer(auth: AuthOptions, encryptedAnswer: any) {
    auth.localTime = Date.now();

    // ! can't concat Array with Uint8Array!
    auth.tmpAesKey = (await CryptoWorker.invokeCrypto('sha1', auth.newNonce.concat(auth.serverNonce)))
    .concat((await CryptoWorker.invokeCrypto('sha1', auth.serverNonce.concat(auth.newNonce))).slice(0, 12));

    auth.tmpAesIv = (await CryptoWorker.invokeCrypto('sha1', auth.serverNonce.concat(auth.newNonce))).slice(12)
    .concat(await CryptoWorker.invokeCrypto('sha1', auth.newNonce.concat(auth.newNonce)), auth.newNonce.slice(0, 4));

    const answerWithHash = new Uint8Array(await CryptoWorker.invokeCrypto('aes-decrypt', encryptedAnswer, auth.tmpAesKey, auth.tmpAesIv));

    const hash = answerWithHash.slice(0, 20);
    const answerWithPadding = answerWithHash.slice(20);

    const deserializer = new TLDeserialization<MTLong>(answerWithPadding, {mtproto: true});
    const response = deserializer.fetchObject('Server_DH_inner_data');

    if(response._ !== 'server_DH_inner_data') {
      throw new Error('[MT] server_DH_inner_data response invalid: ' + response);
    }

    if(!bytesCmp(auth.nonce, response.nonce)) {
      throw new Error('[MT] server_DH_inner_data nonce mismatch');
    }

    if(!bytesCmp(auth.serverNonce, response.server_nonce)) {
      throw new Error('[MT] server_DH_inner_data serverNonce mismatch');
    }

    if(DEBUG) {
      this.log('Done decrypting answer');
    }
    auth.dhPrime = response.dh_prime;
    auth.gA = response.g_a;
    auth.serverTime = response.server_time;
    auth.retry = 0;

    this.verifyDhParams(response.g, auth.dhPrime, auth.gA);

    const offset = deserializer.getOffset();

    if(!bytesCmp(hash, await CryptoWorker.invokeCrypto('sha1', answerWithPadding.slice(0, offset)))) {
      throw new Error('[MT] server_DH_inner_data SHA1 mismatch');
    }

    this.timeManager.applyServerTime(auth.serverTime, auth.localTime);

    if(auth.temp) {
      // * the server counts the lifetime from its own clock
      auth.expiresAt = auth.serverTime + auth.expiresIn;
    }
  }

  private verifyDhParams(g: number, dhPrime: Uint8Array, gA: Uint8Array) {
    if(DEBUG) {
      this.log('Verifying DH params', g, dhPrime, gA);
    }

    const dhPrimeHex = bytesToHex(dhPrime);
    if(g !== DH_G || dhPrimeHex !== DH_PRIME_HEX) {
      // The verified value is from https://core.telegram.org/mtproto/security_guidelines
      throw new Error('[MT] DH params are not verified: unknown dhPrime');
    }

    if(DEBUG) {
      this.log('dhPrime cmp OK');
    }

    const gABigInt = bigIntFromBytes(gA);
    const dhPrimeBigInt = bigInt(dhPrimeHex, 16);

    if(gABigInt.compare(bigInt.one) <= 0) {
      throw new Error('[MT] DH params are not verified: gA <= 1');
    }

    if(gABigInt.compare(dhPrimeBigInt.subtract(bigInt.one)) >= 0) {
      throw new Error('[MT] DH params are not verified: gA >= dhPrime - 1');
    }

    if(DEBUG) {
      this.log('1 < gA < dhPrime-1 OK');
    }

    const twoPow = bigInt(2).pow(2048 - 64);

    if(gABigInt.compare(twoPow) < 0) {
      throw new Error('[MT] DH params are not verified: gA < 2^{2048-64}');
    }
    if(gABigInt.compare(dhPrimeBigInt.subtract(twoPow)) >= 0) {
      throw new Error('[MT] DH params are not verified: gA > dhPrime - 2^{2048-64}');
    }

    if(DEBUG) {
      this.log('2^{2048-64} < gA < dhPrime-2^{2048-64} OK');
    }

    return true;
  }

  private makeClientDh(): ClientDh {
    const b = randomBytes(256);
    const gB = CryptoWorker.invokeCrypto('mod-pow', [DH_G], b, bytesFromHex(DH_PRIME_HEX));
    gB.catch(noop);
    return {b, gB};
  }

  private async sendSetClientDhParams(auth: AuthOptions): Promise<AuthOptions> {
    // * the group is the verified one (verifyDhParams), so the b made ahead for it serves, once
    const clientDh = auth.clientDh ?? this.makeClientDh();
    auth.clientDh = undefined;
    auth.b = clientDh.b;
    const gB = await clientDh.gB;

    const data = new TLSerialization({mtproto: true});
    data.storeObject({
      _: 'client_DH_inner_data',
      nonce: auth.nonce,
      server_nonce: auth.serverNonce,
      retry_id: [0, auth.retry++],
      g_b: gB
    }, 'Client_DH_Inner_Data');

    const dataWithHash = (await CryptoWorker.invokeCrypto('sha1', data.getBuffer())).concat(data.getBytes(true));
    const encryptedData = await CryptoWorker.invokeCrypto('aes-encrypt', dataWithHash, auth.tmpAesKey, auth.tmpAesIv);

    const request = new TLSerialization({mtproto: true});
    request.storeMethod('set_client_DH_params', {
      nonce: auth.nonce,
      server_nonce: auth.serverNonce,
      encrypted_data: encryptedData
    });

    if(DEBUG) {
      this.log('Send set_client_DH_params');
    }

    let deserializer: Awaited<ReturnType<Authorizer['sendPlainRequest']>>;
    try {
      deserializer = await this.sendPlainRequest(auth.transport, request.getBytes(true));
    } catch(err) {
      throw err;
    }

    const response = deserializer.fetchObject('Set_client_DH_params_answer');

    if(response._ !== 'dh_gen_ok' && response._ !== 'dh_gen_retry' && response._ !== 'dh_gen_fail') {
      throw new Error('[MT] Set_client_DH_params_answer response invalid: ' + response._);
    }

    if(!bytesCmp(auth.nonce, response.nonce)) {
      throw new Error('[MT] Set_client_DH_params_answer nonce mismatch');
    }

    if(!bytesCmp(auth.serverNonce, response.server_nonce)) {
      throw new Error('[MT] Set_client_DH_params_answer server_nonce mismatch');
    }

    // let authKey: Uint8Array;
    try {
      var authKey = await CryptoWorker.invokeCrypto('mod-pow', auth.gA, auth.b, auth.dhPrime);
    } catch(err) {
      throw authKey;
    }

    const authKeyHash = await CryptoWorker.invokeCrypto('sha1', authKey),
      authKeyAux = authKeyHash.slice(0, 8),
      authKeyId = authKeyHash.slice(-8);

    if(DEBUG) {
      this.log('Got Set_client_DH_params_answer', response._, authKey);
    }
    switch(response._) {
      case 'dh_gen_ok': {
        const newNonceHash1 = (await CryptoWorker.invokeCrypto('sha1', auth.newNonce.concat([1], authKeyAux))).slice(-16);

        if(!bytesCmp(newNonceHash1, response.new_nonce_hash1)) {
          this.log.error('Set_client_DH_params_answer new_nonce_hash1 mismatch', newNonceHash1, response);
          throw new Error('new_nonce_hash1 mismatch');
        }

        const serverSalt = bytesXor(auth.newNonce.slice(0, 8), auth.serverNonce.slice(0, 8));
        if(DEBUG) {
          this.log('Auth successfull!', authKeyId, authKey, serverSalt);
        }

        auth.authKey = new MTAuthKey(authKey, authKeyId, auth.expiresAt);
        auth.serverSalt = serverSalt;

        return auth;
      }

      case 'dh_gen_retry': {
        const newNonceHash2 = (await CryptoWorker.invokeCrypto('sha1', auth.newNonce.concat([2], authKeyAux))).slice(-16);
        if(!bytesCmp(newNonceHash2, response.new_nonce_hash2)) {
          throw new Error('[MT] Set_client_DH_params_answer new_nonce_hash2 mismatch');
        }

        return this.sendSetClientDhParams(auth);
      }

      case 'dh_gen_fail': {
        const newNonceHash3 = (await CryptoWorker.invokeCrypto('sha1', auth.newNonce.concat([3], authKeyAux))).slice(-16);
        if(!bytesCmp(newNonceHash3, response.new_nonce_hash3)) {
          throw new Error('[MT] Set_client_DH_params_answer new_nonce_hash3 mismatch');
        }

        throw new Error('[MT] Set_client_DH_params_answer fail');
      }
    }
  }

  private getTransportType = () => {
    if(!import.meta.env.VITE_MTPROTO_AUTO || !Modes.multipleTransports) {
      return;
    }

    if(this.getTransportTypePromise) return this.getTransportTypePromise;
    return this.getTransportTypePromise = transportController.pingTransportsRecent().then(({websocket}) => {
      this.transportType = websocket ? 'websocket' : 'https';
      this.log('will use transport:', this.transportType);
    });
  };

  /**
   * One handshake over a connection of its own, which has no deadline but this one: a handshake that hears nothing
   * is given up and its connection closed
   */
  private async authOnOwnConnection(auth: Omit<AuthOptions, 'transport'>) {
    const transport = this.dcConfigurator.chooseServer(auth.dcId, 'client', this.transportType, false);
    try {
      const promise = this.sendReqPQ({...auth, transport});
      promise.catch(noop);
      const made = await withTimeout(promise, OWN_CONNECTION_TIMEOUT);
      if(!made) {
        throw {type: 'TIMEOUT'} as ApiError;
      }

      return made;
    } finally {
      transport.destroy();
    }
  }

  private async _auth(dcId: DcId, anew?: boolean) {
    await this.getTransportType();

    // * the permanent key's handshake
    const auth = {dcId, temp: false, media: false} as const;
    let error: ApiError;
    let retries = 0;
    while(++retries <= 3) {
      try {
        // * a key made anew goes over a connection of its own: the DC's networkers are on the shared one by then. It
        // * is tried again when it hears nothing - the DC waits for this key
        if(anew) {
          return await this.authOnOwnConnection(auth);
        }

        return await this.sendReqPQ({
          ...auth,
          transport: this.dcConfigurator.chooseServer(dcId, 'client', this.transportType, true)
        });
      } catch(err) {
        error = err as ApiError;
      }
    }

    throw error;
  }

  /**
   * The permanent key of a DC, made once and kept.
   *
   * @param anew the kept one is no more: the server has forgotten it
   */
  public auth(dcId: DcId, anew?: boolean) {
    if(anew) {
      delete this.cached[dcId];
    } else if(this.cached[dcId]) {
      return this.cached[dcId];
    }

    const promise = this.cached[dcId] = this._auth(dcId, anew).catch((err) => {
      delete this.cached[dcId];
      throw err;
    });

    // * after the permanent key's handshake, which is first on the wire: the binding waits for it anyway
    if(!anew && Modes.pfs) {
      this.prepareTemp(dcId);
    }

    return promise;
  }

  /**
   * With PFS a new permanent key is followed by a temporary one to talk over. The two handshakes
   * have nothing in common - only the binding needs both keys - so the temporary key of the DC's
   * main cluster is made beside the permanent one, over a connection of its own, and handed to
   * the first `authTemp` that asks for it.
   */
  private prepareTemp(dcId: DcId) {
    const key = '' + dcId;
    if(this.preparedTemp[key]) {
      return;
    }

    const promise = this.preparedTemp[key] = (async() => {
      await this.getTransportType();
      return this.authOnOwnConnection({dcId, temp: true, media: false, expiresIn: TEMP_AUTH_KEY_EXPIRES_IN});
    })();

    promise.catch(() => {
      if(this.preparedTemp[key] === promise) {
        delete this.preparedTemp[key];
      }
    });
  }

  // * the prepared temporary key, if there is one for this DC, it is ready in a moment and still has most of its life.
  // * One that is not is left to itself: the caller's connection makes another, and the sign-in never waits on it
  private async takePreparedTemp(dcId: DcId, media: boolean, expiresIn: number) {
    const key = '' + dcId;
    const promise = this.preparedTemp[key];
    if(!promise || media || expiresIn !== TEMP_AUTH_KEY_EXPIRES_IN) {
      return;
    }

    delete this.preparedTemp[key];
    const prepared = await withTimeout(promise.catch(noop as () => undefined), PREPARED_TEMP_GRACE);
    if(!prepared?.authKey || (prepared.expiresAt - this.timeManager.getServerTime()) < expiresIn / 2) {
      return;
    }

    return prepared;
  }

  /**
   * One attempt at a temporary key over `transport` - or the one prepared beside
   * the permanent key. The caller owns the connection: binding the key goes over it.
   *
   * @param media for the media cluster of the DC, which has keys of its own
   */
  public async authTemp(dcId: DcId, media: boolean, transport: MTTransport, expiresIn: number) {
    return await this.takePreparedTemp(dcId, media, expiresIn) ?? this.sendReqPQ({
      dcId,
      temp: true,
      transport,
      media,
      expiresIn
    });
  }
}
