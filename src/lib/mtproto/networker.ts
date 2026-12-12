/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {gzipPacked, TLDeserialization, TLSerialization} from '@lib/mtproto/tl_utils';
import CryptoWorker from '@lib/crypto/cryptoMessagePort';
import Schema from '@lib/mtproto/schema';
import {logger, LogTypes} from '@lib/logger';
import {DcId, InvokeApiOptions, TrueDcId} from '@types';
import longToBytes from '@helpers/long/longToBytes';
import longFromBytes from '@helpers/long/longFromBytes';
import MTTransport from '@lib/mtproto/transports/transport';
import {nextRandomUint, randomBytes, randomLong} from '@helpers/random';
import Modes from '@config/modes';
import noop from '@helpers/noop';
import {IS_WORKER} from '@helpers/context';
import HTTP from '@lib/mtproto/transports/http';
import type TcpObfuscated from '@lib/mtproto/transports/tcpObfuscated';
import bigInt from 'big-integer';
import {ConnectionStatus, ConnectionStatusChange} from '@lib/mtproto/connectionStatus';
import ctx from '@environment/ctx';
import bufferConcats from '@helpers/bytes/bufferConcats';
import bytesCmp from '@helpers/bytes/bytesCmp';
import bytesCmpConstTime from '@helpers/bytes/bytesCmpConstTime';
import bytesToHex from '@helpers/bytes/bytesToHex';
import isObject from '@helpers/object/isObject';
import forEachReverse from '@helpers/array/forEachReverse';
import sortLongsArray from '@helpers/long/sortLongsArray';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {TimeManager} from '@lib/mtproto/timeManager';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import makeError from '@helpers/makeError';
import safeAssign from '@helpers/object/safeAssign';
import {MTAuthKey} from '@lib/mtproto/authKey';
import {MessageKeyUtils} from '@lib/mtproto/messageKeyUtils';
import type TempAuthKeys from '@lib/mtproto/tempAuthKeys';
import getTransportError from '@lib/mtproto/transports/getTransportError';
import gzipCompress from '@helpers/gzipCompress';

export type MTMessageOptions = InvokeApiOptions & Partial<{
  noResponse: boolean,
  longPoll: boolean,

  canCleanup: boolean,
  notContentRelated: boolean,
  noSchedule: boolean,
  messageId: MTLong,

  resending: Set<MTLong>
}>;

export type MTMessage = InvokeApiOptions & MTMessageOptions & {
  msg_id: MTLong,
  seq_no: number,
  body?: Uint8Array | number[],
  isAPI?: boolean,

  acked?: boolean,

  deferred?: CancellablePromise<void>,

  container?: boolean,
  inner?: MTLong[],
  resending?: Set<MTLong>,

  humanReadable?: string,

  notContentRelated?: boolean,
  noSchedule?: boolean,

  resultType?: string,

  longPoll?: boolean,
  noResponse?: boolean, // only with http (http_wait for longPoll)

  // auth.bindTempAuthKey: its msg_id and session are sealed inside
  bindTempAuthKey?: boolean
};

type InitConnectionParams = {
  id: number,
  deviceModel?: string,
  systemVersion?: string,
  version?: string,
  systemLangCode?: string,
  langPack?: string,
  langCode?: string
};

/** Whether a transport brings the answer in the response to `send` (HTTP), instead of a read loop of its own: a socket's `send` returns nothing (MTTransport), so what an HTTP send is followed up with (response body, long poll, offline state) belongs to the transport that took the bytes */
function isHTTPTransport(transport: MTTransport) {
  return !import.meta.env.VITE_MTPROTO_HAS_WS || transport instanceof HTTP;
}

const TEST_RESEND_RPC: string = undefined;
let TESTING_RESENDING_RPC = !!TEST_RESEND_RPC;
const TEST_NO_ACKS = false;
const TEST_HTTP_DROPPING_REQUESTS = import.meta.env.VITE_MTPROTO_HAS_HTTP && false;
const HTTP_POLLING_NEEDED_FOR_FILES = true;
const CHECK_CONNECTION_MAX_PERIOD = TEST_HTTP_DROPPING_REQUESTS ? 0 : 15;

const DRAIN_TIMEOUT = 10000;
// `cleanupSent` goes through all that waits for an answer: done for every message sent, it would cost the square of what is in flight
const CLEANUP_SENT_PERIOD = 1000;
const delays: {
  [k in 'client' | 'file']: {
    disconnectDelayMin: number,
    disconnectDelayMax: number,
    pingInterval: number,
    pingMaxTime: number,
    connectionTimeout: number
  }
} = {
  client: {
    disconnectDelayMin: 7,
    disconnectDelayMax: 20,
    pingInterval: 2000,
    pingMaxTime: 5,
    connectionTimeout: 5000
  },
  file: {
    disconnectDelayMin: 10,
    disconnectDelayMax: 24,
    pingInterval: 3000,
    pingMaxTime: 7,
    connectionTimeout: 7500
  }
};
// don't clean these in `cleanupSent`: the server can be asked to resend the response
const RESEND_OPTIONS: MTMessageOptions = {notContentRelated: true, noSchedule: true};
const HTTP_WAIT_OPTIONS: MTMessageOptions = {notContentRelated: true, canCleanup: true, longPoll: true};
let invokeAfterMsgConstructor: number;
let networkerTempId = 0;

export default class MTPNetworker {
  public dcId: DcId;
  private permAuthKey: MTAuthKey;
  private authKey: MTAuthKey;

  public isFileNetworker: boolean;
  private isFileUpload: boolean;
  private isFileDownload: boolean;

  private lastServerMessages: Set<MTLong> = new Set();

  // sent-but-unacked requests keep their serialized body alive (an upload part is 512 KB), so a networker that stops acking is a growing buffer pile (see memoryStats)
  public getMemoryStats() {
    let bodyBytes = 0, sent = 0;
    for(const msgId in this.sentMessages) {
      ++sent;
      const body = this.sentMessages[msgId]?.body;
      bodyBytes += (body as Uint8Array)?.byteLength ?? (body as number[])?.length ?? 0;
    }

    return {
      sentMessages: sent,
      sentMessageBodyBytes: bodyBytes,
      pendingMessages: Object.keys(this.pendingMessages).length,
      pendingAcks: this.pendingAcks.length,
      sentResendReq: this.sentResendReq.size,
      lastServerMessages: this.lastServerMessages.size
    };
  }

  private sentMessages: {
    [msgId: MTLong]: MTMessage
  } = {};

  private pendingMessages: {[msgId: MTLong]: number} = {};
  private pendingAcks: Array<MTLong> = [];
  private pendingResendReq: MTLong[] = [];
  private sentResendReq: Map<MTLong, MTMessage> = new Map();
  public connectionInited: boolean;

  private nextReqTimeout: number;
  private nextReq: number = 0;

  private longPollInterval: number;
  private longPollPending: number;
  private checkConnectionRetryAt: number;
  private checkConnectionTimeout: number;
  private checkConnectionPeriod = 0;
  private sleepAfter: number;
  private offline = false;
  private sendingLongPoll: boolean;

  private seqNo: number;
  private prevSessionId: Uint8Array;
  private sessionId: Uint8Array;
  private serverSalt: Uint8Array;

  private lastResendReq: {
    reqMsgId: MTLong,
    msgIds: MTPNetworker['pendingResendReq']
  };

  private name: string;
  private log: ReturnType<typeof logger>;

  public isOnline = false;
  private status: ConnectionStatus = ConnectionStatus.Closed;
  private lastResponseTime = 0;
  private lastCleanupSentTime = 0;

  private debug = Modes.debug;

  public activeRequests = 0;

  public onDrain: () => void;
  private onDrainTimeout: number;

  public transport: MTTransport;

  private pingDelayDisconnectDeferred: CancellablePromise<string>;
  private lastPingTime: number;
  private lastPingStartTime: number;
  private lastPingDelayDisconnectId: string;

  private delays: typeof delays[keyof typeof delays];

  private tempAuthKeys?: TempAuthKeys;

  private timeManager: TimeManager;

  private getInitConnectionParams: () => InitConnectionParams;
  private getBaseDcId: () => Promise<TrueDcId>;
  private createLogger?: typeof logger;
  private isForcedStopped?: () => boolean;
  private updatesProcessor?: (obj: any) => void;
  private onConnectionStatus?: (status: ConnectionStatusChange) => void;
  private onServerSalt?: (serverSalt: Uint8Array) => void;
  private onAuthKeyNotFound?: () => void;

  constructor(options: {
    timeManager: TimeManager,
    dcId: DcId,
    permAuthKey: MTAuthKey,
    authKey?: MTAuthKey,
    serverSalt?: Uint8Array,
    tempAuthKeys?: TempAuthKeys,
    isFileUpload: boolean,
    isFileDownload: boolean,
    getInitConnectionParams: MTPNetworker['getInitConnectionParams'],
    getBaseDcId: MTPNetworker['getBaseDcId'],
    createLogger?: MTPNetworker['createLogger'],
    isForcedStopped?: MTPNetworker['isForcedStopped'],
    updatesProcessor?: MTPNetworker['updatesProcessor'],
    onConnectionStatus?: MTPNetworker['onConnectionStatus'],
    onServerSalt?: MTPNetworker['onServerSalt'],
    onAuthKeyNotFound?: MTPNetworker['onAuthKeyNotFound']
  }) {
    safeAssign(this, options);
    this.tempAuthKeys?.attach(this);

    this.isFileNetworker = this.isFileUpload || this.isFileDownload;
    this.delays = this.isFileNetworker ? delays.file : delays.client;

    const suffix = this.isFileUpload ? '-U' : this.isFileDownload ? '-D' : '';
    this.name = 'NET-' + this.dcId + suffix;
    this.log = (this.createLogger ?? logger)(
      this.name + (suffix ? '' : '-C') + '-' + networkerTempId++,
      LogTypes.Log | LogTypes.Error | LogTypes.Warn | (this.debug ? LogTypes.Debug : 0)
    );
    this.log('constructor');

    this.updateSession();
  }

  private updateSession() {
    this.log('update session');
    this.seqNo = 0;
    this.prevSessionId = this.sessionId;
    this.sessionId = randomBytes(8);
  }

  private updateSentMessage(sentMessageId: MTLong) {
    const log = this.log.bindPrefix('updateSentMessage');
    const sentMessage = this.sentMessages[sentMessageId];
    if(!sentMessage) {
      log.error('no sentMessage', sentMessageId);
      return false;
    }

    log('updating', sentMessage);

    delete this.sentMessages[sentMessageId];

    if(sentMessage.container) {
      let deleted = false;
      forEachReverse(sentMessage.inner, (innerSentMessageId, idx) => {
        const innerSentMessage = this.updateSentMessage(innerSentMessageId);
        if(!innerSentMessage) {
          sentMessage.inner.splice(idx, 1);
          deleted = true;
        } else {
          sentMessage.inner[idx] = innerSentMessage.msg_id;
        }
      });

      if(deleted && !sentMessage.inner.length) {
        log('deleted container', sentMessage);
        return;
      }
    }

    sentMessage.msg_id = this.timeManager.generateId();
    sentMessage.seq_no = this.generateSeqNo(sentMessage.notContentRelated);

    log('old and new', sentMessageId, sentMessage.msg_id);

    this.sentMessages[sentMessage.msg_id] = sentMessage;

    return sentMessage;
  }

  private generateSeqNo(notContentRelated?: boolean) {
    let seqNo = this.seqNo * 2;

    if(!notContentRelated) {
      seqNo++;
      this.seqNo++;
    }

    return seqNo;
  }

  public wrapMtpCall(method: string, params: any, options: MTMessageOptions) {
    const serializer = new TLSerialization({mtproto: true});

    serializer.storeMethod(method, params);

    const messageId = this.timeManager.generateId();
    const seqNo = this.generateSeqNo();
    const message: MTMessage = {
      msg_id: messageId,
      seq_no: seqNo,
      body: serializer.getBytes(true),
      humanReadable: method
    };

    if(Modes.debug) {
      this.log('MT call', method, params, messageId, seqNo);
    }

    return this.pushMessage(message, options);
  }

  public wrapMtpMessage(object: any, options: MTMessageOptions) {
    const serializer = new TLSerialization({mtproto: true});
    serializer.storeObject(object, 'Object');

    const messageId = this.timeManager.generateId();
    const seqNo = this.generateSeqNo(options.notContentRelated);
    const message: MTMessage = {
      msg_id: messageId,
      seq_no: seqNo,
      body: serializer.getBytes(true),
      humanReadable: object._
    };

    if(Modes.debug) {
      this.log('MT message', object, messageId, seqNo);
    }

    return this.pushMessage(message, options);
  }

  private storeApiCall(serializer: TLSerialization, method: string, params: any, options: InvokeApiOptions, log: ReturnType<typeof logger>) {
    if(options.afterMessageId) {
      if(invokeAfterMsgConstructor === undefined) {
        const m = Schema.API.methods.find((m) => m.method === 'invokeAfterMsg');
        invokeAfterMsgConstructor = m ? +m.id : 0;
      }

      if(invokeAfterMsgConstructor) {
        log('store invokeAfterMsg');
        serializer.storeInt(invokeAfterMsgConstructor, 'invokeAfterMsg');
        serializer.storeLong(options.afterMessageId, 'msg_id');
      } else {
        log.error('no invokeAfterMsg');
      }
    }

    options.resultType = serializer.storeMethod(method, params);
  }

  public wrapApiCall(method: string, params: any = {}, options: InvokeApiOptions = {}): Promise<any> {
    const log = this.log.bindPrefix('wrapApiCall');
    const serializer = new TLSerialization(options);

    if(!this.connectionInited) {
      log('adding invokeWithLayer');

      serializer.storeMethod('invokeWithLayer', {
        layer: Schema.layer,
        query: (serializer: TLSerialization) => {
          const initConnectionParams = this.getInitConnectionParams();
          serializer.storeMethod('initConnection', {
            api_id: initConnectionParams.id,
            device_model: initConnectionParams.deviceModel,
            system_version: initConnectionParams.systemVersion,
            app_version: initConnectionParams.version,
            system_lang_code: initConnectionParams.systemLangCode,
            lang_pack: initConnectionParams.langPack,
            lang_code: initConnectionParams.langCode,
            query: (serializer: TLSerialization) => {
              this.storeApiCall(serializer, method, params, options, log);
            }
          });
        }
      });
    } else {
      this.storeApiCall(serializer, method, params, options, log);
    }

    const messageId = this.timeManager.generateId();
    const seqNo = this.generateSeqNo();
    let body = serializer.getBytes(true);
    if(options.gzipCompress) {
      const packed = gzipCompress(body);
      const wrapper = new TLSerialization({startMaxLength: (packed.length + 67) & ~3});
      wrapper.storeInt(gzipPacked, 'gzip_packed[id]');
      wrapper.storeBytes(packed, 'gzip_packed[packed_data]');
      body = wrapper.getBytes(true);
    }
    const message: MTMessage = {
      msg_id: messageId,
      seq_no: seqNo,
      body,
      isAPI: true,
      humanReadable: method
    };

    log('call', method, message, params, options);

    return this.pushMessage(message, options);
  }

  /** Binds the temporary key this networker talks over to the permanent one. The inner message carries the msg_id and session of the call itself, so the call goes as it is with no initConnection around it; re-sent under another msg_id or session it is refused and simply made again */
  public async bindTempAuthKey(): Promise<boolean> {
    const {authKey, permAuthKey, sessionId} = this;
    const permAuthKeyId = longFromBytes(permAuthKey.id);
    const nonce = longFromBytes(randomBytes(8));
    const msgId = this.timeManager.generateId();
    const seqNo = this.generateSeqNo();

    this.log('binding temporary auth key', bytesToHex(authKey.id), authKey.expiresAt);

    const inner = new TLSerialization({mtproto: true});
    inner.storeObject({
      _: 'bind_auth_key_inner',
      nonce,
      temp_auth_key_id: longFromBytes(authKey.id),
      perm_auth_key_id: permAuthKeyId,
      temp_session_id: longFromBytes(sessionId),
      expires_at: authKey.expiresAt
    }, 'BindAuthKeyInner');

    // The server expects the inner binding message encrypted with the permanent key under MTProto 1.0.
    const encryptedMessage = await this.getEncryptedOutput({
      msg_id: msgId,
      seq_no: 0,
      body: inner.getBytes(true)
    }, true);

    const serializer = new TLSerialization();
    const resultType = serializer.storeMethod('auth.bindTempAuthKey', {
      perm_auth_key_id: permAuthKeyId,
      nonce,
      expires_at: authKey.expiresAt,
      encrypted_message: encryptedMessage
    });

    const message: MTMessage = {
      msg_id: msgId,
      seq_no: seqNo,
      body: serializer.getBytes(true),
      resultType,
      bindTempAuthKey: true,
      humanReadable: 'auth.bindTempAuthKey'
    };

    return this.pushMessage(message, {}) as Promise<any>;
  }

  public changeTransport(transport?: MTTransport) {
    const oldTransport = this.transport;
    if(oldTransport) {
      oldTransport.destroy();

      this.clearNextReq();

      this.connectionInited = false;

      if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
        if(this.longPollInterval) {
          clearInterval(this.longPollInterval);
          this.longPollInterval = undefined;
        }

        this.clearCheckConnectionTimeout();
      }
    }

    this.log('change transport', transport, oldTransport);

    if(import.meta.env.VITE_MTPROTO_HAS_WS) {
      this.clearPingDelayDisconnect();
    }

    this.transport = transport;
    if(!transport) {
      return;
    }

    transport.networker = this;
    transport.noScheduler = true;

    if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      if(isHTTPTransport(transport)) {
        if(!this.isFileNetworker || HTTP_POLLING_NEEDED_FOR_FILES) {
          this.longPollInterval = ctx.setInterval(this.checkLongPoll, 10000);
          this.checkLongPoll();
        }

        this.checkConnection('changed transport');
      }
    }

    if(import.meta.env.VITE_MTPROTO_HAS_WS) {
      if((transport as TcpObfuscated).connection) {
        if(transport.connected) {
          this.setConnectionStatus(ConnectionStatus.Connected);
        }
      }
    }

    this.resend();
  }

  public destroy() {
    this.log('destroy');
    this.changeTransport();
    this.tempAuthKeys?.detach(this);
  }

  private hasAuthKey() {
    const tempAuthKeys = this.tempAuthKeys;
    if(!tempAuthKeys || tempAuthKeys.isUsable(this.authKey)) {
      return true;
    }

    const authKey = tempAuthKeys.getAuthKey();
    if(!authKey) {
      return false;
    }

    this.setAuthKey(authKey);
    return true;
  }

  /** A new key is a new session on the server: everything sent is sent again there, under ids of the new session */
  private setAuthKey(authKey: MTAuthKey) {
    this.log('switching to temporary auth key', bytesToHex(authKey.id), authKey.expiresAt);

    this.authKey = authKey;
    this.serverSalt = authKey.serverSalt;
    this.connectionInited = false;
    this.updateSession();

    for(const msgId of sortLongsArray(Object.keys(this.sentMessages))) {
      delete this.pendingMessages[msgId];
      if(this.sentMessages[msgId].container) {
        delete this.sentMessages[msgId];
      } else {
        this.updateSentMessage(msgId);
      }
    }

    this.resend();
  }

  public forceReconnectTimeout() {
    if((this.transport as TcpObfuscated).reconnect) {
      (this.transport as TcpObfuscated).reconnect();
    } else {
      this.resend();
    }
  }

  public forceReconnect() {
    if((this.transport as TcpObfuscated).forceReconnect) {
      (this.transport as TcpObfuscated).forceReconnect();
    } else {
      this.checkConnection('force reconnect');
    }
  }

  private clearPingDelayDisconnect() {
    const deferred = this.pingDelayDisconnectDeferred;
    this.pingDelayDisconnectDeferred = undefined;
    this.lastPingDelayDisconnectId = undefined;

    if(deferred) {
      deferred.reject();
    }
  }

  public sendPingDelayDisconnect = () => {
    if(
      this.pingDelayDisconnectDeferred ||
      !this.transport ||
      !this.transport.connected ||
      this.isStopped()
    ) return;

    const deferred = this.pingDelayDisconnectDeferred = deferredPromise();
    const delays = this.delays;
    const pingMaxTime = this.delays.pingMaxTime;
    const lastPingTime = Math.min(this.lastPingTime ?? 0, pingMaxTime);
    const disconnectDelay = Math.round(delays.disconnectDelayMin + lastPingTime / pingMaxTime * (delays.disconnectDelayMax - delays.disconnectDelayMin));
    const timeoutTime = disconnectDelay * 1000;
    const startTime = this.lastPingStartTime = Date.now();
    const pingId = this.lastPingDelayDisconnectId = randomLong();
    const options: MTMessageOptions = {notContentRelated: true, canCleanup: true};
    this.wrapMtpCall('ping_delay_disconnect', {
      ping_id: pingId,
      disconnect_delay: disconnectDelay
    }, options);

    const log = this.log.bindPrefix('sendPingDelayDisconnect');
    log.debug(`ping, timeout=${timeoutTime}, lastPingTime=${this.lastPingTime}, msgId=${options.messageId}, pingId=${pingId}`);
    const rejectTimeout = ctx.setTimeout(deferred.reject.bind(deferred), timeoutTime);

    const onResolved = (reason: string) => {
      clearTimeout(rejectTimeout);
      const elapsedTime = Date.now() - startTime;
      this.lastPingTime = elapsedTime / 1000;
      log.debug(`pong, reason='${reason}', time=${lastPingTime}, msgId=${options.messageId}`);
      if(elapsedTime > timeoutTime) {
        throw undefined;
      } else {
        return pause(Math.max(0, this.delays.pingInterval - elapsedTime));
      }
    };

    const onTimeout = () => {
      clearTimeout(rejectTimeout);
      const transport = this.transport as TcpObfuscated;
      if(
        this.pingDelayDisconnectDeferred !== deferred ||
        !transport?.connection ||
        this.isStopped()
      ) {
        return;
      }

      log.error('catch, closing connection', this.lastPingTime, options.messageId);
      transport.connection.close();
    };

    const onFinally = () => {
      if(this.pingDelayDisconnectDeferred !== deferred) {
        return;
      }

      this.pingDelayDisconnectDeferred = undefined;
      this.sendPingDelayDisconnect();
    };

    deferred
    .then(onResolved)
    .catch(onTimeout)
    .finally(onFinally);
  };

  private checkLongPoll = () => {
    if(!import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      return;
    }

    if(this.isFileNetworker && !HTTP_POLLING_NEEDED_FOR_FILES) {
      return;
    }

    const log = this.log.bindPrefix('checkLongPoll');

    if(
      this.offline ||
      (this.longPollPending && Date.now() < this.longPollPending) ||
      this.isStopped()
    ) {
      log('no lp this time');
      return;
    }

    log('check', this.longPollPending);

    const isClean = this.cleanupSent();
    this.getBaseDcId().then((baseDcId) => {
      if(isClean && (
        baseDcId !== this.dcId ||
          (this.sleepAfter && Date.now() > this.sleepAfter)
      )) {
        log.warn('send long-poll for DC is delayed', this.sleepAfter);
        return;
      }

      this.sendLongPoll();
    });
  };

  private sendLongPoll() {
    if(!import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      return;
    }

    const log = this.log.bindPrefix('sendLongPoll');
    if(this.sendingLongPoll) {
      log('already sending');
      return;
    }

    this.sendingLongPoll = true;
    const maxWait = 25000;

    this.longPollPending = Date.now() + maxWait;
    log('send', this.longPollPending);

    this.wrapMtpCall('http_wait', {
      max_delay: 500,
      wait_after: 150,
      max_wait: maxWait
    }, {
      ...HTTP_WAIT_OPTIONS,
      noResponse: true
    }).then(() => {
      log('success');
      this.longPollPending = undefined;
      setTimeout(this.checkLongPoll, 0);
    }, (error: ErrorEvent) => {
      log('failed', error);
    }).finally(() => {
      this.sendingLongPoll = undefined;
    });
  }

  private checkConnection = (event: Event | string) => {
    if(!import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      return;
    }

    const log = this.log.bindPrefix('checkConnection');

    log('check connection', event);
    this.clearCheckConnectionTimeout();

    if(!this.transport) {
      log.warn('no transport for checkConnection');
      return;
    }

    if(!this.hasAuthKey()) {
      log('no auth key yet');
      this.checkConnectionTimeout = ctx.setTimeout(() => this.checkConnection('waiting for auth key'), 1000);
      return;
    }

    const serializer = new TLSerialization({mtproto: true});
    const pingId = randomLong();

    serializer.storeMethod('ping', {
      ping_id: pingId
    });

    const pingMessage = {
      msg_id: this.timeManager.generateId(),
      seq_no: this.generateSeqNo(true),
      body: serializer.getBytes(true)
    };

    if(this.offline) {
      this.setConnectionStatus(ConnectionStatus.Connecting);
    }

    this.sendEncryptedRequest(pingMessage).then(() => {
      log('got ping');
      this.toggleOffline(false);
    }, () => {
      log('still error, delay', this.checkConnectionPeriod * 1000);
      this.checkConnectionTimeout = ctx.setTimeout(() => this.checkConnection('from failed checkConnection request'), this.checkConnectionPeriod * 1000 | 0);
      this.checkConnectionPeriod = Math.min(CHECK_CONNECTION_MAX_PERIOD, this.checkConnectionPeriod * 1.5);
    });
  };

  private clearCheckConnectionTimeout() {
    if(!import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      return;
    }

    if(this.checkConnectionTimeout) {
      clearTimeout(this.checkConnectionTimeout);
      this.checkConnectionTimeout = undefined;
    }
  }

  private toggleOffline(offline: boolean) {
    if(!import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      return;
    }

    if(this.offline !== offline) {
      this.offline = offline;

      this.clearCheckConnectionTimeout();
      if(offline) {
        this.clearNextReq();

        if(this.checkConnectionPeriod < 1.5) {
          this.checkConnectionPeriod = 0;
        }

        const delay = this.checkConnectionPeriod * 1000 | 0;
        this.checkConnectionRetryAt = Date.now() + delay;
        this.setConnectionStatus(ConnectionStatus.Closed, this.checkConnectionRetryAt);
        this.checkConnectionTimeout = ctx.setTimeout(() => this.checkConnection('from toggleOffline'), delay);
        this.checkConnectionPeriod = Math.min(CHECK_CONNECTION_MAX_PERIOD, (1 + this.checkConnectionPeriod) * 1.5);

        // attach in the main realm (legacy main-thread MTProto or Modes.noWorker): VITE_MTPROTO_WORKER is unset only in the legacy case, IS_WORKER covers both at runtime
        if(!IS_WORKER) {
          document.body.addEventListener('online', this.checkConnection, false);
          document.body.addEventListener('focus', this.checkConnection, false);
        }
      } else {
        this.onTransportOpen();
        this.checkLongPoll();

        if(!IS_WORKER) {
          document.body.removeEventListener('online', this.checkConnection);
          document.body.removeEventListener('focus', this.checkConnection);
        }
      }
    } else {
      this.setConnectionStatus(
        offline ? ConnectionStatus.Closed : ConnectionStatus.Connected,
        offline ? this.checkConnectionRetryAt : undefined
      );
    }
  }

  private handleSentEncryptedRequestHTTP(promise: ReturnType<MTPNetworker['sendEncryptedRequest']>, message: MTMessage, noResponseMessages: MTMessage[]) {
    if(!import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      return;
    }

    promise.then(async(result) => {
      this.toggleOffline(false);

      await this.onTransportData(result);

      this.checkLongPoll();
      this.checkConnectionPeriod = Math.max(1.1, Math.sqrt(this.checkConnectionPeriod));

      return true;
    }, (error) => {
      this.log.error('encrypted request failed', error, message);

      this.pushResend(message.msg_id);

      // * over HTTP a transport error comes as the status code; a temporary
      // * key gone this way is simply replaced, anything else waits offline
      const authKeyNotFound = (error?.originalError as Response)?.status === 404;
      if(authKeyNotFound) {
        this.onTransportError(-404);
      }

      if(!authKeyNotFound || !this.tempAuthKeys) {
        this.toggleOffline(true);
      }

      return false;
    }).then((shouldResolve) => {
      this.settleNoResponseMessages(noResponseMessages, shouldResolve);
    });
  }

  /** An http_wait is answered by the response to its own send and by nothing else, so whoever sent it settles it: a pending long poll keeps `sendLongPoll` from sending another. By the message and not by its id: an http_wait leaves `sentMessages` as soon as it goes out */
  private settleNoResponseMessages(noResponseMessages: MTMessage[], shouldResolve: boolean) {
    if(!import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      return;
    }

    noResponseMessages.forEach(({msg_id, deferred}) => {
      delete this.sentMessages[msg_id];
      delete this.pendingMessages[msg_id];
      shouldResolve ? deferred?.resolve() : deferred?.reject();
    });
  }

  private pushMessage(message: MTMessage, options: MTMessageOptions) {
    let promise: CancellablePromise<void>;
    if(!options.notContentRelated || options.noResponse) {
      promise = deferredPromise();
    }

    this.sentMessages[message.msg_id] = Object.assign(
      message,
      options,
      promise ? {deferred: promise} : undefined
    );

    this.pendingMessages[message.msg_id] = 0;

    if(!options.noSchedule) {
      this.scheduleRequest();
    }

    if(isObject(options)) {
      options.messageId = message.msg_id;
    }

    return promise;
  }

  public attachPromise(promise: Promise<any>, message: MTMessage) {
    const canIncrement = true;
    const timeout = setTimeout(() => {
      if(this.lastResponseTime && (Date.now() - this.lastResponseTime) < this.delays.connectionTimeout) {
        return;
      }

      this.log.error('timeout', message);
      if(this.isOnline) {
        this.setConnectionStatus(ConnectionStatus.TimedOut);
      }
    }, this.delays.connectionTimeout);

    promise.catch(noop).finally(() => {
      clearTimeout(timeout);
      this.setConnectionStatus(ConnectionStatus.Connected);

      if(canIncrement) {
        --this.activeRequests;
        this.setDrainTimeout();
      }
    });

    if(canIncrement) {
      ++this.activeRequests;
      if(this.onDrainTimeout) {
        clearTimeout(this.onDrainTimeout);
        this.onDrainTimeout = undefined;
      }
    }
  }

  public setDrainTimeout() {
    if(!this.activeRequests && this.onDrain && !this.onDrainTimeout) {
      this.onDrainTimeout = ctx.setTimeout(() => {
        this.onDrainTimeout = undefined;
        this.log('drain');
        this.onDrain();
      }, DRAIN_TIMEOUT);
    }
  }

  public setConnectionStatus(status: ConnectionStatus, retryAt?: number, scheduleRequestIfOnline = true) {
    const isOnline = status === ConnectionStatus.Connected;
    const willChange = this.status !== status;
    this.isOnline = isOnline;
    this.status = status;

    if(willChange) {
      this.onConnectionStatus?.({
        _: 'networkerStatus',
        status,
        dcId: this.dcId,
        name: this.name,
        isFileNetworker: this.isFileNetworker,
        isFileDownload: this.isFileDownload,
        isFileUpload: this.isFileUpload,
        retryAt
      });

      if(this.isOnline && scheduleRequestIfOnline) {
        this.scheduleRequest();
      }

      if((this.transport as TcpObfuscated)?.connection) {
        this.clearPingDelayDisconnect();
        this.sendPingDelayDisconnect();
      }
    }
  }

  public onTransportOpen() {
    this.setConnectionStatus(ConnectionStatus.Connected);
    this.cleanupSent();
    if(!TEST_HTTP_DROPPING_REQUESTS) this.resend();
  }

  private pushResend(messageId: MTLong, delay = 100) {
    const log = this.log.bindPrefix('pushResend');
    const sentMessage = this.sentMessages[messageId];
    if(!sentMessage) {
      log.warn('no sentMessage', messageId);
      return;
    }

    const value = delay ? Date.now() + delay : 0;
    if(sentMessage.container) {
      for(const innerMsgId of sentMessage.inner) {
        this.pushResend(innerMsgId, delay);
      }

      log('deleting container', messageId);
      delete this.sentMessages[messageId];
    } else {
      if(
        this.pendingMessages[messageId] !== undefined &&
        this.pendingMessages[messageId] <= value
      ) {
        log('already pending', messageId);
        return;
      }

      this.pendingMessages[messageId] = value;
    }

    if(sentMessage.acked) {
      log.error('acked message?', sentMessage);
    }

    log('push', sentMessage, delay);

    this.scheduleRequest(delay);
  }

  public isStopped() {
    return (this.isForcedStopped?.() ?? false) && !this.isFileNetworker;
  }

  private performScheduledRequest() {
    const log = this.log.bindPrefix('performScheduledRequest');
    if(this.isStopped()) {
      log('is stopped');
      return false;
    }

    if(!this.hasAuthKey()) {
      log('waiting for temporary auth key');
      return false;
    }

    let lengthOverflow = false;
    let hasApiCall: boolean, hasHttpWait: boolean;
    if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      hasApiCall = hasHttpWait = false;
    }

    if(this.pendingAcks.length) {
      const ackMsgIds = this.pendingAcks.splice(0, Math.min(8192, this.pendingAcks.length));

      this.wrapMtpMessage({
        _: 'msgs_ack',
        msg_ids: ackMsgIds
      }, {
        canCleanup: true,
        notContentRelated: true,
        noSchedule: true
      });

      log.debug('acking messages', ackMsgIds);

      if(this.pendingAcks.length) {
        lengthOverflow = true;
      }
    }

    const pendingResendReqLength = this.pendingResendReq.length;
    if(pendingResendReqLength) {
      const msgIds = this.pendingResendReq.splice(0, Math.min(8192, pendingResendReqLength));
      const options: MTMessageOptions = {...RESEND_OPTIONS, resending: new Set(msgIds)};
      this.wrapMtpMessage({
        _: 'msg_resend_req',
        msg_ids: msgIds
      }, options);

      const sentMessage = this.sentMessages[options.messageId];
      msgIds.forEach((msgId) => {
        this.sentResendReq.set(msgId, sentMessage);
      });

      log.debug('resending requests', options.messageId, msgIds);

      if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
        hasApiCall = true;
      }

      if(this.pendingResendReq.length) {
        lengthOverflow = true;
      }
    }

    let outMessage: MTMessage;
    const messages: typeof outMessage[] = [];

    let messagesByteLen = 0;

    // containers never get here: they are not in pendingMessages
    const keys = sortLongsArray(Object.keys(this.pendingMessages));
    for(const messageId of keys) {
      const message = this.sentMessages[messageId];
      if(message?.body) {
        const messageByteLength = message.body.length + 32;

        if((messagesByteLen + messageByteLength) > 655360) {
          log.warn('length overflow', message, messages);
          lengthOverflow = true;

          if(outMessage) {
            break;
          }
        }

        messages.push(message);
        messagesByteLen += messageByteLength;

        if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
          if(message.isAPI || message.bindTempAuthKey) {
            hasApiCall = true;
          } else if(message.longPoll) {
            hasHttpWait = true;
          }
        }

        outMessage = message;
      } else {
        log.error('no body', message, messageId);
      }

      delete this.pendingMessages[messageId];
    }

    if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      if(isHTTPTransport(this.transport)) {
        if(hasApiCall && !hasHttpWait) {
          const options: MTMessageOptions = {...HTTP_WAIT_OPTIONS, noSchedule: true};
          this.wrapMtpCall('http_wait', {
            max_delay: 500,
            wait_after: 150,
            max_wait: 3000
          }, options);

          const message = this.sentMessages[options.messageId];
          messages.push(message);
          delete this.pendingMessages[message.msg_id]
          log('appended http_wait', message.msg_id);
        }
      }
    }

    if(!messages.length) {
      log('no messages to send');
      return;
    }

    let noResponseMessages: MTMessage[];
    if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      noResponseMessages = messages.filter((message) => message.noResponse);
    }

    if(messages.length > 1) {
      const container = this.generateContainerMessage(messagesByteLen, messages);
      outMessage = container.messageWithBody;

      this.sentMessages[outMessage.msg_id] = container.message;
    } else {
      this.sentMessages[outMessage.msg_id] = outMessage;
    }

    const promise = this.sendEncryptedRequest(outMessage, noResponseMessages);
    // over a socket nothing waits for it: what doesn't go out (the networker was taken off its connection meanwhile) is sent again on reconnect
    promise.catch(noop);

    // what needs no answer is forgotten as it goes out, and so is a container of nothing else
    for(const message of messages) {
      this.cleanupSentMessage(message.msg_id);
    }

    if(outMessage.container) {
      this.cleanupSentMessage(outMessage.msg_id);
    }

    if((Date.now() - this.lastCleanupSentTime) >= CLEANUP_SENT_PERIOD) {
      this.cleanupSent();
    }

    if(lengthOverflow) {
      log('scheduling next request because of overflow');
      this.scheduleRequest();
    }
  }

  private generateContainerMessage(messagesByteLen: number, messages: MTMessage[]) {
    const container = new TLSerialization({
      mtproto: true,
      startMaxLength: messagesByteLen + 64
    });

    container.storeInt(0x73f1f8dc, 'CONTAINER[id]');
    container.storeInt(messages.length, 'CONTAINER[count]');

    const innerMessages = messages.map((message, i) => {
      container.storeLong(message.msg_id, 'CONTAINER[' + i + '][msg_id]');
      container.storeInt(message.seq_no, 'CONTAINER[' + i + '][seq_no]');
      container.storeInt(message.body.length, 'CONTAINER[' + i + '][bytes]');
      container.storeRawBytes(message.body, 'CONTAINER[' + i + '][body]');
      return message.msg_id;
    });

    const message: MTMessage = {
      msg_id: this.timeManager.generateId(),
      seq_no: this.generateSeqNo(true),
      container: true,
      inner: innerMessages,
      notContentRelated: true
    };

    this.log.warn('container', message.msg_id, message.seq_no, innerMessages);

    return {
      message,
      messageWithBody: Object.assign({body: container.getBytes(true)}, message)
    };
  }

  private async getEncryptedMessage(authKey: MTAuthKey, dataWithPadding: Uint8Array, padding: number, v1?: boolean) {
    const msgKey = await MessageKeyUtils.getMsgKey(
      authKey.key,
      padding && v1 ? dataWithPadding.subarray(0, -padding) : dataWithPadding,
      false,
      v1
    );

    const messageKeyData = await MessageKeyUtils.getAesKeyIv(
      authKey.key,
      msgKey,
      false,
      v1
    );

    const encryptedBytes = await CryptoWorker.invokeCrypto(
      'aes-encrypt',
      dataWithPadding,
      messageKeyData.aesKey,
      messageKeyData.aesIv
    );

    return {
      bytes: encryptedBytes,
      msgKey,
      messageKeyData
    };
  }

  private async getDecryptedMessage(authKey: MTAuthKey, msgKey: Uint8Array, encryptedData: Uint8Array) {
    const messageKeyData = await MessageKeyUtils.getAesKeyIv(
      authKey.key,
      msgKey,
      true
    );

    return CryptoWorker.invokeCrypto(
      'aes-decrypt',
      encryptedData,
      messageKeyData.aesKey,
      messageKeyData.aesIv
    );
  }

  private async getEncryptedOutput(message: MTMessage, v1?: boolean) {
    // * taken before anything is awaited: the key may be switched meanwhile
    const authKey = v1 ? this.permAuthKey : this.authKey;
    const messageLength = message.body.length;
    const data = new TLSerialization({
      startMaxLength: messageLength + 2048
    });

    if(v1) {
      const random = randomBytes(128 / 8);
      data.storeIntBytes(random, 128, 'random');
    } else {
      data.storeIntBytes(this.serverSalt, 64, 'salt');
      data.storeIntBytes(this.sessionId, 64, 'session_id');
    }

    data.storeLong(message.msg_id, 'message_id');
    data.storeInt(message.seq_no, 'seq_no');

    data.storeInt(messageLength, 'message_data_length');
    data.storeRawBytes(message.body, 'message_data');

    let paddingLength = (16 - (data.getOffset() % 16)) + 16 * (1 + nextRandomUint(8) % 5);
    if(v1) {
      paddingLength = (32 + messageLength) % 16;
      if(paddingLength) {
        paddingLength = 16 - paddingLength;
      }
    }

    const padding = randomBytes(paddingLength);
    const dataWithPadding = bufferConcats(data.getBuffer(), padding);

    const encryptedResult = await this.getEncryptedMessage(authKey, dataWithPadding, paddingLength, v1);

    const request = new TLSerialization({
      startMaxLength: encryptedResult.bytes.length + 256
    });
    request.storeIntBytes(authKey.id, 64, 'auth_key_id');
    request.storeIntBytes(encryptedResult.msgKey, 128, 'msg_key');
    request.storeRawBytes(encryptedResult.bytes, 'encrypted_data');

    const requestData = request.getBytes(true);
    return requestData;
  }

  private async sendEncryptedRequest(message: MTMessage, noResponseMessages?: MTMessage[]) {
    const log = this.log.bindPrefix('sendEncryptedRequest');

    let requestData: Uint8Array;
    try {
      requestData = await this.getEncryptedOutput(message);
    } catch(error) {
      // nothing went out and the follow-up below is never reached: over HTTP nothing else would settle the http_wait the batch carried. The transport has not been read yet, so the one it would have gone to answers for it
      if(import.meta.env.VITE_MTPROTO_HAS_HTTP && noResponseMessages && isHTTPTransport(this.transport)) {
        this.handleSentEncryptedRequestHTTP(Promise.reject(error), message, noResponseMessages);
      } else {
        log.error('could not encrypt', error, message);
      }

      throw error;
    }

    // taken once, after the encryption: the transport may have been swapped meanwhile (`https` -> `websocket` right after startup), and everything below follows the one that is here now
    const transport = this.transport;
    if(!transport) {
      log.error('trying to send something when offline', transport, this);
    }

    log.debug('sending', message, [message.msg_id].concat(message.inner || []), requestData.length);
    const promise: Promise<Uint8Array> = transport ? transport.send(requestData) as any : Promise.reject({});

    if(!import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      return promise;
    }

    // a socket returns nothing here and answers through its own read loop, where an http_wait of this batch would wait forever
    if(!isHTTPTransport(transport)) {
      if(noResponseMessages) {
        this.settleNoResponseMessages(noResponseMessages, false);
      }

      return promise;
    }

    const baseError = makeError('NETWORK_BAD_RESPONSE');
    baseError.code = 406;

    const responsePromise = promise.then((result) => {
      if(!result?.byteLength) {
        throw baseError;
      }

      return result;
    }, (error) => {
      if(error !== baseError) {
        const newError = makeError('NETWORK_BAD_REQUEST');
        newError.originalError = error;
        error = newError;
      }

      throw error;
    });

    // attached here, not by the caller: only now is it known that the message went out over HTTP and its answer is on its way in the response body
    if(noResponseMessages) {
      this.handleSentEncryptedRequestHTTP(responsePromise, message, noResponseMessages);
    }

    return responsePromise;
  }

  public async onTransportData(data: Uint8Array, packetTime: number = Date.now()) {
    // nothing readable came back and it is never silently dropped: an empty packet off a socket is a stray frame, but no packet at all means a send that was to bring an answer answered nothing, so everything unanswered goes out again, as after a reconnect
    if(!data?.byteLength) {
      this.log.error('no packet to handle', data, this.transport);
      if(!data) {
        this.resend();
      }

      return;
    }

    const errorCode = getTransportError(data);
    if(errorCode !== undefined) {
      this.onTransportError(errorCode);
      return;
    }

    let response: Awaited<ReturnType<MTPNetworker['parseResponse']>>;
    try {
      response = await this.parseResponse(data);
    } catch(err) {
      this.log.error('can\'t parse response', err);
      return;
    }

    if(response.authKey !== this.authKey) {
      return;
    }

    this.processMessage(response.response, response.messageId, response.sessionId, packetTime);
  }

  private onTransportError(code: number) {
    this.log.error('transport error', code);
    if(code !== -404) {
      return;
    }

    if(this.tempAuthKeys) {
      this.tempAuthKeys.invalidate(this.authKey);
    } else {
      this.onAuthKeyNotFound?.();
    }
  }

  public async parseResponse(responseBuffer: Uint8Array) {
    this.lastResponseTime = Date.now();

    let deserializer = new TLDeserialization(responseBuffer);

    const authKey = this.authKey;
    const authKeyId = deserializer.fetchIntBytes(64, true, 'auth_key_id');
    if(!authKey || !bytesCmp(authKeyId, authKey.id)) {
      const hex = bytesToHex(authKeyId.slice().reverse());
      const possibleNumber = 0xffffffff - parseInt(hex, 16);
      throw new Error('[MT] Invalid auth_key_id error: ' + possibleNumber + ' ' + hex);
    }

    const msgKey = deserializer.fetchIntBytes(128, true, 'msg_key');
    const encryptedData = deserializer.fetchRawBytes(responseBuffer.byteLength - deserializer.getOffset(), true, 'encrypted_data');

    const dataWithPadding = await this.getDecryptedMessage(authKey, msgKey, encryptedData);
    const calcMsgKey = await MessageKeyUtils.getMsgKey(authKey.key, dataWithPadding, true);
    if(!bytesCmpConstTime(msgKey, calcMsgKey)) {
      this.log.warn('[MT] msg_keys', msgKey, calcMsgKey);
      this.updateSession();
      throw new Error('[MT] server msgKey mismatch, updating session');
    }

    deserializer = new TLDeserialization<MTLong>(dataWithPadding, {mtproto: true});

    deserializer.fetchIntBytes(64, true, 'salt');
    const sessionId = deserializer.fetchIntBytes(64, true, 'session_id');
    const messageId = deserializer.fetchLong('message_id') as MTLong;

    if(!bytesCmp(sessionId, this.sessionId) &&
      (!this.prevSessionId || !bytesCmp(sessionId, this.prevSessionId))) {
      this.log.warn('sessions', sessionId, this.sessionId, this.prevSessionId, dataWithPadding);
      throw new Error('[MT] Invalid server session_id: ' + bytesToHex(sessionId));
    }

    const seqNo = deserializer.fetchInt('seq_no');

    const totalLength = dataWithPadding.byteLength;

    const messageBodyLength = deserializer.fetchInt('message_data[length]');
    let offset = deserializer.getOffset();

    if((messageBodyLength % 4) ||
      messageBodyLength > (totalLength - offset)) {
      throw new Error('[MT] Invalid body length: ' + messageBodyLength);
    }
    const messageBody = deserializer.fetchRawBytes(messageBodyLength, true, 'message_data');

    offset = deserializer.getOffset();
    const paddingLength = totalLength - offset;
    if(paddingLength < 12 || paddingLength > 1024) {
      throw new Error('[MT] Invalid padding length: ' + paddingLength);
    }

    const response = this.parseResponseMessageBody(messageBody);
    return {
      response,
      messageId,
      sessionId,
      seqNo,
      authKey
    };
  }

  private parseResponseMessageBody(messageBody: Uint8Array) {
    const deserializer = new TLDeserialization<MTLong>(messageBody, {
      mtproto: true,
      override: {
        mt_message: (result: any, field: string) => {
          result.msg_id = deserializer.fetchLong(field + '[msg_id]');
          result.seqno = deserializer.fetchInt(field + '[seqno]');
          result.bytes = deserializer.fetchInt(field + '[bytes]');

          const offset = deserializer.getOffset();

          try {
            result.body = deserializer.fetchObject('Object', field + '[body]');
          } catch(e) {
            this.log.error('parse error', (e as Error).message, (e as Error).stack);
            result.body = {
              _: 'parse_error',
              error: e
            };
          }

          if(deserializer.getOffset() !== (offset + result.bytes)) {
            deserializer.setOffset(offset + result.bytes);
          }
        },
        mt_rpc_result: (result: any, field: any) => {
          result.req_msg_id = deserializer.fetchLong(field + '[req_msg_id]');

          const sentMessage = this.sentMessages[result.req_msg_id];
          const type = sentMessage && sentMessage.resultType || 'Object';

          if(result.req_msg_id && !sentMessage) {
            return;
          }

          try {
            result.result = deserializer.fetchObject(type, field + '[result]');
          } catch(err) {
            // a result this client cannot read (nested deeper than the stack goes) reads the same way every time: its request fails, rather than waiting for good and being sent again on every reconnect
            this.log.error('can\'t parse result', type, err);
            result.result = {_: 'rpc_error', error_code: 400, error_message: 'NETWORK_RESULT_UNREADABLE'};
          }
        }
      }
    });

    return deserializer.fetchObject('', 'INPUT');
  }

  private applyServerSalt(newServerSalt: string) {
    const serverSalt = longToBytes(newServerSalt);
    this.serverSalt = new Uint8Array(serverSalt);
    this.authKey.serverSalt = this.serverSalt;
    if(!this.tempAuthKeys) {
      this.onServerSalt?.(this.serverSalt);
    }
  }

  private clearNextReq() {
    const log = this.log.bindPrefix('clearNextReq').debug;
    if(!this.nextReq) {
      log('nothing to clear');
      return;
    }

    if(this.nextReqTimeout) {
      log('clear');
      clearTimeout(this.nextReqTimeout);
      this.nextReqTimeout = 0;
    }

    this.nextReq = 0;
  }

  // ! a timeout slows the socket down a lot (even zero)
  public scheduleRequest(delay?: number) {
    const log = this.log.bindPrefix('scheduleRequest').debug;

    if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      if(isHTTPTransport(this.transport)) {
        if(this.offline) {
          this.checkConnection('forced schedule');
        }

        delay ||= 0; // set zero timeout to pack other messages too
      }
    }

    const nextReq = Date.now() + (delay || 0);
    if(this.nextReq && (delay === undefined || this.nextReq <= nextReq)) {
      log('already has nextReq', this.nextReq, nextReq);
      return;
    }

    log('delay', delay);

    const cb = () => {
      if(perf) {
        log('timeout delay', performance.now() - perf);
      }

      this.clearNextReq();

      if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
        if(isHTTPTransport(this.transport)) {
          if(this.offline) {
            log('cancel scheduled');
            return;
          }
        }
      }

      this.performScheduledRequest();
    };

    let perf: number;
    if(delay !== undefined) {
      perf = performance.now();
      if(this.nextReqTimeout) {
        clearTimeout(this.nextReqTimeout);
        this.nextReqTimeout = 0;
      }

      this.nextReq = nextReq;
      this.nextReqTimeout = ctx.setTimeout(cb, delay);
    } else {
      cb();
    }
  }

  private ackMessage(msgId: MTLong) {
    if(TEST_NO_ACKS) {
      this.log('skipping sending ack', msgId);
      return;
    }

    this.pendingAcks.push(msgId);

    let delay: number;

    if(import.meta.env.VITE_MTPROTO_HAS_HTTP) {
      if(isHTTPTransport(this.transport)) {
        delay = 30000;
      }
    }

    this.scheduleRequest(delay);
  }

  private processResentReqMessage(messageId: MTLong) {
    const resendRequestMessage = this.sentResendReq.get(messageId);
    if(resendRequestMessage) {
      resendRequestMessage.resending.delete(messageId);
      if(!resendRequestMessage.resending.size) {
        delete this.sentMessages[resendRequestMessage.msg_id];
      }

      this.sentResendReq.delete(messageId);
    }
  }

  private reqResend(msgId: MTLong) {
    this.log.debug('req resend', msgId);

    if(!this.pendingResendReq.includes(msgId)) this.pendingResendReq.push(msgId);
    this.scheduleRequest(100);
  }

  public cleanupSent() {
    const log = this.log.bindPrefix('cleanupSent', this.debug ? LogTypes.Log : LogTypes.None);
    let notEmpty = false;
    const sentMessages = this.sentMessages;
    this.lastCleanupSentTime = Date.now();
    log.group('start');
    Object.keys(sentMessages).forEach((msgId) => {
      if(this.cleanupSentMessage(msgId)) {
        log('clean failed', msgId);
        notEmpty = true;
      }
    });

    log('end', notEmpty);
    log.groupEnd();
    return !notEmpty;
  }

  private cleanupSentMessage(msgId: MTLong) {
    const sentMessages = this.sentMessages;
    const message = sentMessages[msgId];
    if(!message) {
      return false;
    }

    if(message.canCleanup && this.pendingMessages[msgId] === undefined) {
      delete sentMessages[msgId];
      return false;
    }

    if(message.container) {
      if(message.inner.some((innerMsgId) => sentMessages[innerMsgId])) {
        return true;
      }

      delete sentMessages[msgId];
      return false;
    }

    return true;
  }

  private processMessageAck(messageId: Long) {
    const sentMessage = this.sentMessages[messageId];
    if(sentMessage && !sentMessage.acked) {
      sentMessage.acked = true;
    }
  }

  private processError(rawError: {error_message: string, error_code: number}) {
    const matches = (rawError.error_message || '').match(/^([A-Z_0-9]+\b)(: (.+))?/) || [];
    rawError.error_code = rawError.error_code;

    const error = makeError(
      matches[1] as any || 'UNKNOWN',
      matches[3] || ('CODE#' + rawError.error_code + ' ' + rawError.error_message)
    );
    error.originalError = rawError;
    error.code = !rawError.error_code || rawError.error_code <= 0 ? 500 : rawError.error_code;
    return error;
  }

  public resend() {
    this.log.warn('resending all messages');

    const sentMessages = this.sentMessages;
    for(const id in sentMessages) {
      const msg = sentMessages[id];
      if(msg.body || msg.container) {
        this.pushResend(id);
      }
    }

    if((this.transport as TcpObfuscated)?.connection) {
      this.clearPingDelayDisconnect();
      this.sendPingDelayDisconnect();
    }
  }

  private applyServerTime(messageId: string) {
    const serverTime = bigInt(messageId).shiftRight(32).toJSNumber();
    this.log('applying server time', serverTime);
    return this.timeManager.applyServerTime(serverTime);
  }

  public processMessage(message: any, messageId: MTLong, sessionId: Uint8Array | number[], packetTime?: number) {
    const log = this.log.bindPrefix('processMessage');
    if(message._ === 'messageEmpty') {
      log.warn('messageEmpty', message, messageId);
      return;
    }

    const msgidInt = parseInt(messageId.substr(0, -10), 10);
    if(msgidInt % 2) {
      log.warn('server even message id', messageId, message);
      return;
    }

    log.debug('process message', message, messageId, packetTime ? Date.now() - packetTime : undefined);

    this.pingDelayDisconnectDeferred?.resolve('any message');

    switch(message._) {
      case 'msg_container': {
        for(const innerMessage of message.messages) {
          this.processMessage(innerMessage, innerMessage.msg_id, sessionId);
        }

        break;
      }

      case 'bad_server_salt': {
        log('bad server salt', message);

        this.applyServerSalt(message.new_server_salt);

        if(this.sentMessages[message.bad_msg_id]) {
          this.pushResend(message.bad_msg_id);
        }

        this.ackMessage(messageId);

        break;
      }

      case 'bad_msg_notification': {
        log.error('bad msg notification', message);

        switch(message.error_code) {
          case 16:    // * msg_id too low
          case 17:    // * msg_id too high
          case 32:    // * msg_seqno too low
          case 33:    // * msg_seqno too high
          case 64: {  // * invalid container
            const changedTimeOffset = this.applyServerTime(messageId);
            if(message.error_code === 17 || changedTimeOffset) {
              this.updateSession();
            }

            const badMessage = this.updateSentMessage(message.bad_msg_id);
            if(badMessage) {
              this.pushResend(badMessage.msg_id);
            }
          }
        }

        break;
      }

      case 'message': {
        if(this.lastServerMessages.has(messageId)) {
          log.warn('server same messageId', messageId, message);
          this.ackMessage(messageId);
          return;
        }

        this.lastServerMessages.add(messageId);
        if(this.lastServerMessages.size > 100) {
          const first = this.lastServerMessages.values().next().value;
          this.lastServerMessages.delete(first);
        }

        this.processMessage(message.body, message.msg_id, sessionId);
        break;
      }

      case 'new_session_created': {
        this.ackMessage(messageId);

        log.debug('new_session_created', message);

        this.processMessageAck(message.first_msg_id);
        this.applyServerSalt(message.server_salt);

        if(!this.isFileNetworker) {
          this.getBaseDcId().then((baseDcId) => {
            if(baseDcId === this.dcId) {
              this.updatesProcessor?.(message);
            }
          });
        }
        break;
      }

      case 'msgs_ack': {
        log.debug('got acks', message.msg_ids);
        for(const msgId of message.msg_ids) {
          this.processMessageAck(msgId);
        }

        break;
      }

      case 'msg_detailed_info': {
        const sentMessage = this.sentMessages[message.msg_id];
        if(!sentMessage) {
          this.ackMessage(message.answer_msg_id);
          break;
        }
      }

      case 'msg_new_detailed_info': {
        if(this.pendingAcks.includes(message.answer_msg_id)) {
          break;
        }

        this.reqResend(message.answer_msg_id);
        break;
      }

      case 'msgs_state_info': {
        const sentMessageId = message.req_msg_id;
        const sentMessage = this.sentMessages[sentMessageId];
        log('got msgs_state_info', sentMessage, message);
        if(sentMessage) {
          delete this.sentMessages[sentMessageId];

          // * a msg_resend_req is done with its state: the answers it waited for are not coming
          sentMessage.resending?.forEach((answerId) => {
            if(this.sentResendReq.get(answerId) === sentMessage) {
              this.sentResendReq.delete(answerId);
            }
          });
        }

        const arr = [
          [this.lastResendReq, this.pendingResendReq] as const
        ];

        for(const [lastResend, pendingResend] of arr) {
          if(lastResend?.reqMsgId === sentMessageId && pendingResend.length) {
            for(const badMsgId of lastResend.msgIds) {
              indexOfAndSplice(pendingResend, badMsgId);
            }
          }
        }

        break;
      }

      case 'rpc_result': {
        if(TEST_RESEND_RPC && message.result._ === TEST_RESEND_RPC && TESTING_RESENDING_RPC) {
          TESTING_RESENDING_RPC = undefined;
          this.reqResend(messageId);
          break;
        }

        this.ackMessage(messageId);

        const sentMessageId = message.req_msg_id;
        const sentMessage = this.sentMessages[sentMessageId];

        this.processMessageAck(sentMessageId);
        if(sentMessage) {
          const {deferred} = sentMessage;
          const {result} = message;
          if(result._ === 'rpc_error') {
            // * the server has forgotten the binding: the request waits for
            // * the next key and goes again over it
            if(this.tempAuthKeys && result.error_message === 'AUTH_KEY_PERM_EMPTY') {
              log.warn('temporary auth key is not bound anymore', sentMessage);
              this.tempAuthKeys.invalidate(this.authKey);
              break;
            }

            const error = this.processError(result);
            log('rpc error', result, sentMessage, error);
            deferred?.reject(error);
          } else {
            log('rpc result', result, sentMessage);
            deferred?.resolve(result);

            if(sentMessage.isAPI && !this.connectionInited) {
              this.connectionInited = true;
            }
          }

          this.processResentReqMessage(messageId);

          delete this.sentMessages[sentMessageId];
        } else {
          log('rpc result for unknown message:', sentMessageId, message);
        }

        break;
      }

      case 'pong': {
        const pingId = message.ping_id;
        if(this.lastPingDelayDisconnectId === pingId) {
          const deferred = this.pingDelayDisconnectDeferred;
          if(deferred) {
            deferred.resolve('pong');
          } else {
            log('ping deferred deleted', pingId);
          }
        }

        break;
      }

      default:
        this.ackMessage(messageId);

        this.updatesProcessor?.(message);
        break;
    }
  }
}
