import {readFileSync} from 'node:fs';
import {createServer, type Server} from 'node:http';
import {createRequire} from 'node:module';
import type {AddressInfo} from 'node:net';
import {dirname, join} from 'node:path';
import type {Updates} from '@layer';
import {SimError, SimServer, type Params, type SimServerOptions, type SimSession} from '../index.ts';
import {raise} from '../world.ts';
import {ctr, ige, legacyAes, messageAes, messageKey, randomBytes, rsaDecrypt, sha1, sha256, startExchange, toLong} from './crypto.ts';
import {Faults} from './faults.ts';
import {SIM_ROOT} from './root.ts';
import {LAYER, TLReader, TLWriter, getMethodType, gzipPack, writeObject, writeResult, type TLObject} from './tl.ts';

/*
 * A Telegram data centre that speaks real MTProto 2.0 over WebSocket: the obfuscated abridged transport, the key exchange with an RSA key of its
 * own, temporary keys, salts, containers, acknowledgements. All five DCs are one server, told apart by the path: /dc2/client.
 */

// by its file: asked for by name, vitest gives the package's browser stub
const load = createRequire(join(SIM_ROOT, 'dc.ts'));
const {WebSocketServer} = load(join(dirname(load.resolve('ws/package.json')), 'index.js')) as {WebSocketServer: any};

const RSA_KEY = JSON.parse(readFileSync(join(SIM_ROOT, 'simRsaKey.json'), 'utf8'));
const HOME_DC = 2;
const GZIP_FROM = 512;
/** packets kept for a session that is away; one more and the session is forgotten, which the client learns by `new_session_created` */
const MAX_WAITING = 200;

const RPC_RESULT = 0xf35c6d01;
const MSG_CONTAINER = 0x73f1f8dc;

type AuthKey = {
  id: string,
  key: Buffer,
  dcId: number,
  salt: Buffer,
  expiresAt?: number,
  /** the permanent key a temporary one is bound to */
  perm?: AuthKey,
  api?: SimSession,
  isInited?: boolean,
  isTemp: boolean
};

type Waiting = {seqNo: number, body: Buffer};

type Session = {
  id: string,
  key: AuthKey,
  connection?: Connection,
  contentCount: number,
  waiting: Map<string, Waiting>,
  seen: Set<string>,
  answers: Map<string, Buffer>,
  running: Map<string, Promise<boolean>>
};

type Exchange = {
  nonce: Buffer, serverNonce: Buffer, newNonce?: Buffer, dh?: ReturnType<typeof startExchange>, expiresAt?: number, isTemp?: boolean, aes?: {key: Buffer, iv: Buffer},
  /** the last answer, for who has lost it */
  done?: TLObject
};

export type SimDcOptions = Partial<SimServerOptions> & {log?: (...args: any[]) => void};

export class SimDc {
  public server: SimServer;
  public faults = new Faults();
  /** The simulator's own failures (an answer that does not fit the schema, a packet it cannot read): a test expects none */
  public errors: string[] = [];
  /** How many connections were taken and packets refused with bad_server_salt: that a fault has worked is seen by them */
  public counts = {connections: 0, badSalts: 0};
  /** Every method called, in order */
  public calls: {method: string, params: Params, userId: number, connection: Connection}[] = [];
  public port: number;
  private http: Server;
  private keys = new Map<string, AuthKey>();
  /** By the client's nonce. Not of a connection: a client whose connection is lost goes on with the exchange over another */
  public exchanges = new Map<string, Exchange>();
  private sessions = new Map<string, Session>();
  private connections = new Set<Connection>();
  private timer: ReturnType<typeof setInterval>;
  private lastId = BigInt(0);
  private isOffline = false;
  private receivers = new Map<SimSession, Session>();
  public log: (...args: any[]) => void;

  constructor(options: SimDcOptions = {}) {
    this.server = new SimServer({now: Date.now, ...options});
    this.log = options.log ?? (() => {});
  }

  public async listen(port = 0) {
    this.http = createServer((_, response) => response.writeHead(404).end());
    const sockets = new WebSocketServer({server: this.http, handleProtocols: () => 'binary', maxPayload: 1 << 24});
    // it repeats the HTTP server's own errors, a port in use among them: `listen` rejects with those
    sockets.on('error', () => {});
    sockets.on('connection', (socket: any, request: any) => {
      const match = /^\/dc([1-5])\/(client|download|upload)$/.exec(request.url);
      if(!match || this.isOffline) return socket.terminate();
      const connection = new Connection(this, socket, +match[1], match[2]);
      this.connections.add(connection);
      ++this.counts.connections;
      socket.on('close', () => {
        this.connections.delete(connection);
        for(const session of this.sessions.values()) if(session.connection === connection) session.connection = undefined;
      });
    });
    await new Promise<void>((resolve, reject) => {
      this.http.once('error', reject);
      this.http.listen(port, '127.0.0.1', resolve);
    });
    this.port = (this.http.address() as AddressInfo).port;
    this.timer = setInterval(() => this.server.tick(), 200);
    return this;
  }

  public async close() {
    clearInterval(this.timer);
    this.disconnect();
    await new Promise((resolve) => this.http.close(resolve));
  }

  // * what a test may do to the network and the keys

  public disconnect() {
    for(const connection of this.connections) connection.socket.terminate();
  }

  /** The connections open now of one kind: 'client', 'download' or 'upload' */
  public connectionsOf(type: string) {
    return [...this.connections].filter((connection) => connection.type === type);
  }

  /** No connection is taken until it is false again */
  public setOffline(offline: boolean) {
    this.isOffline = offline;
    if(offline) this.disconnect();
  }

  /** The next packet of every session is refused with bad_server_salt */
  public changeSalts() {
    for(const key of this.keys.values()) key.salt = randomBytes(8);
  }

  /** As if their time was over: the client is answered -404 and has to make new ones */
  public forgetTempKeys() {
    this.forgetKeys((key) => key.isTemp);
  }

  public forgetKeys(check: (key: {isTemp: boolean, dcId: number}) => boolean) {
    for(const [id, key] of this.keys) if(check(key)) this.keys.delete(id);
    for(const session of this.sessions.values()) if(check(session.key)) this.forgetSession(session);
  }

  private forgetSession(session: Session) {
    this.sessions.delete(`${session.key.id}/${session.id}`);
    const api = this.apiOf(session.key);
    if(this.receivers.get(api) !== session) return;
    this.receivers.delete(api);
    api.onUpdates = undefined;
  }

  /** What the client keeps in localStorage when it is signed in: a page given this opens on the chat list */
  public signIn(userId: number): {[key: string]: string} {
    const key = this.addKey(randomBytes(256), HOME_DC, randomBytes(8));
    this.apiOf(key).userId = userId;
    const keyHex = key.key.toString('hex'), saltHex = key.salt.toString('hex');
    const account = {userId, dcId: HOME_DC, date: this.server.world.date, [`dc${HOME_DC}_auth_key`]: keyHex, [`dc${HOME_DC}_server_salt`]: saltHex, auth_key_fingerprint: keyHex.slice(0, 8)};
    return {
      account1: JSON.stringify(account),
      dc: String(HOME_DC),
      user_auth: JSON.stringify({date: this.server.world.date, id: userId, dcID: HOME_DC}),
      [`dc${HOME_DC}_auth_key`]: JSON.stringify(keyHex),
      [`dc${HOME_DC}_server_salt`]: JSON.stringify(saltHex),
      auth_key_fingerprint: JSON.stringify(keyHex.slice(0, 8))
    };
  }

  // * keys and sessions

  public addKey(key: Buffer, dcId: number, salt: Buffer, expiresAt?: number): AuthKey {
    const id = sha1(key).subarray(12).toString('hex');
    const authKey: AuthKey = {id, key, dcId, salt, expiresAt, isTemp: expiresAt !== undefined};
    this.keys.set(id, authKey);
    return authKey;
  }

  public findKey(id: string) {
    const key = this.keys.get(id);
    if(key?.expiresAt !== undefined && key.expiresAt <= this.server.world.date) {
      this.keys.delete(id);
      return;
    }
    return key;
  }

  /** The authorization behind a key: a temporary one acts for the permanent one it is bound to */
  public apiOf(key: AuthKey): SimSession {
    const root = key.perm ?? key;
    return root.api ??= this.server.connect();
  }

  public openSession(id: string, key: AuthKey, connection: Connection, firstMsgId: bigint) {
    const mapKey = `${key.id}/${id}`;
    let session = this.sessions.get(mapKey);
    if(session) {
      if(session.connection !== connection) {
        session.connection = connection;
        for(const [msgId, waiting] of session.waiting) connection.sendMessage(session, BigInt(msgId), waiting.seqNo, waiting.body);
      }
      return session;
    }

    session = {id, key, connection, contentCount: 0, waiting: new Map(), seen: new Set(), answers: new Map(), running: new Map()};
    this.sessions.set(mapKey, session);
    this.send(session, writeObject({
      _: 'new_session_created', first_msg_id: firstMsgId, unique_id: randomBytes(8).readBigInt64LE(), server_salt: toLong(key.salt)
    }), {isContent: true});
    return session;
  }

  /** Sends it now, or keeps it for the session's next connection; a content-related one is kept until acknowledged */
  public send(session: Session, body: Buffer, options: {isContent: boolean, isAnswer?: boolean, twice?: boolean}) {
    const id = this.nextId(options.isAnswer);
    const seqNo = session.contentCount * 2 + (options.isContent ? 1 : 0);
    if(options.isContent) {
      ++session.contentCount;
      session.waiting.set(String(id), {seqNo, body});
      if(session.waiting.size > MAX_WAITING && !session.connection) {
        this.forgetSession(session);
        return;
      }
    }

    session.connection?.sendMessage(session, id, seqNo, body);
    if(options.twice) session.connection?.sendMessage(session, id, seqNo, body);
  }

  private nextId(isAnswer?: boolean) {
    const now = this.server.world.now();
    let id = BigInt(Math.floor(now / 1000)) << BigInt(32) | BigInt(Math.floor(now % 1000 * 4294967.296)) & ~BigInt(3);
    if(id <= this.lastId) id = this.lastId + BigInt(4);
    this.lastId = id;
    return id | BigInt(isAnswer ? 1 : 3);
  }

  /** The updates of an authorization go to the one session that asked for something last and did not say it wants none */
  public receiveUpdates(session: Session) {
    const api = this.apiOf(session.key);
    if(this.receivers.get(api) === session) return;
    this.receivers.set(api, session);
    let held: {packet: Buffer, behind: number}[] = [];
    api.onUpdates = (updates) => {
      const names = [updates._, ...('updates' in updates ? updates.updates.map(({_}) => _) : 'update' in updates ? [updates.update._] : [])] as string[];
      const packet = this.encode(() => writeObject(updates as Updates & TLObject));
      if(!packet) return;
      const send = () => {
        this.send(session, packet, {isContent: true});
        const isDue = held.map((item) => --item.behind <= 0);
        const due = held.filter((_, idx) => isDue[idx]);
        held = held.filter((_, idx) => !isDue[idx]);
        due.forEach((item) => this.send(session, item.packet, {isContent: true}));
      };
      const fault = this.faults.takeUpdate(names);
      if(fault && 'behind' in fault) {
        held.push({packet, behind: fault.behind});
        return;
      }

      if(!fault) send();
      else if('after' in fault) setTimeout(send, fault.after);
      else if('twice' in fault) {
        this.send(session, packet, {isContent: true});
        send();
      }
    };
  }

  public encode<T>(write: () => T): T | undefined {
    try {
      return write();
    } catch(err) {
      this.fail(err);
    }
  }

  public fail(err: unknown) {
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    this.errors.push(message);
    this.log('SIMULATOR ERROR', message);
  }
}

class Connection {
  public socket: any;
  private dc: SimDc;
  private dcId: number;
  public type: string;
  private decoder?: ReturnType<typeof ctr>;
  private encoder: ReturnType<typeof ctr>;
  private received = Buffer.alloc(0);

  constructor(dc: SimDc, socket: any, dcId: number, type: string) {
    this.dc = dc;
    this.socket = socket;
    this.dcId = dcId;
    this.type = type;
    socket.on('error', () => {});
    socket.on('message', (data: Buffer) => {
      try {
        this.onData(Buffer.from(data));
      } catch(err) {
        dc.fail(err);
        socket.terminate();
      }
    });
  }

  // * the transport

  private onData(data: Buffer) {
    this.received = Buffer.concat([this.received, this.decoder ? this.decoder.update(data) : data]);
    if(!this.decoder) {
      if(this.received.length < 64) return;
      const init = this.received.subarray(0, 64), rest = this.received.subarray(64), reversed = Buffer.from(init).reverse();
      this.decoder = ctr(init.subarray(8, 40), init.subarray(40, 56));
      this.encoder = ctr(reversed.subarray(8, 40), reversed.subarray(40, 56));
      const tag = this.decoder.update(init).subarray(56, 60);
      if(!tag.equals(Buffer.alloc(4, 0xef))) throw new Error('Transport: not the abridged one: ' + tag.toString('hex'));
      this.received = this.decoder.update(rest);
    }

    for(;;) {
      const {received} = this;
      if(!received.length) return;
      const isLong = received[0] === 0x7f, head = isLong ? 4 : 1;
      if(received.length < head) return;
      const length = (isLong ? received.readUIntLE(1, 3) : received[0]) * 4;
      if(received.length < head + length) return;
      this.received = received.subarray(head + length);
      this.onPacket(received.subarray(head, head + length));
    }
  }

  private sendPacket(packet: Buffer) {
    if(this.socket.readyState !== 1) return;
    const words = packet.length / 4;
    const head = words < 0x7f ? Buffer.from([words]) : Buffer.from([0x7f, words & 0xff, words >> 8 & 0xff, words >> 16 & 0xff]);
    this.socket.send(this.encoder.update(Buffer.concat([head, packet])));
  }

  private sendTransportError(code: number) {
    this.sendPacket(new TLWriter().int(code).finish());
  }

  private onPacket(packet: Buffer) {
    const keyId = packet.subarray(0, 8);
    if(keyId.equals(Buffer.alloc(8))) return this.onPlain(packet);

    const key = this.dc.findKey(keyId.toString('hex'));
    if(!key) return this.sendTransportError(-404);
    if(key.dcId !== this.dcId) return this.sendTransportError(-444);

    const msgKey = packet.subarray(8, 24);
    const aes = messageAes(key.key, msgKey, false);
    const data = ige(packet.subarray(24), aes.key, aes.iv, false);
    if(!messageKey(key.key, data, false).equals(msgKey)) throw new Error('MTProto: msg_key does not match');

    const reader = new TLReader(data);
    const salt = reader.raw(8), sessionId = reader.raw(8).toString('hex'), msgId = reader.ulong(), seqNo = reader.int(), length = reader.int();
    if(length % 4 || length > reader.left || reader.left - length < 12 || reader.left - length > 1024) throw new Error('MTProto: bad length ' + length);

    const session = this.dc.openSession(sessionId, key, this, msgId);
    const notify = (code: number) => this.dc.send(session, writeObject({_: 'bad_msg_notification', bad_msg_id: msgId, bad_msg_seqno: seqNo, error_code: code}), {isContent: false});
    if(msgId & BigInt(3)) return notify(18);
    const sentAt = Number(msgId >> BigInt(32)), {date} = this.dc.server.world;
    if(sentAt < date - 300) return notify(16);
    if(sentAt > date + 30) return notify(17);
    if(!salt.equals(key.salt)) {
      ++this.dc.counts.badSalts;
      return this.dc.send(session, writeObject({
        _: 'bad_server_salt', bad_msg_id: msgId, bad_msg_seqno: seqNo, error_code: 48, new_server_salt: toLong(key.salt)
      }), {isContent: false});
    }

    this.onMessage(session, String(msgId), seqNo, reader.raw(length));
  }

  public sendMessage(session: Session, id: bigint, seqNo: number, body: Buffer) {
    const {key} = session;
    const plain = new TLWriter().raw(key.salt).raw(Buffer.from(session.id, 'hex')).long(id).int(seqNo).int(body.length).raw(body).finish();
    const padding = 12 + (16 - (plain.length + 12) % 16) % 16;
    const padded = Buffer.concat([plain, randomBytes(padding)]);
    const msgKey = messageKey(key.key, padded, true), aes = messageAes(key.key, msgKey, true);
    this.sendPacket(Buffer.concat([Buffer.from(key.id, 'hex'), msgKey, ige(padded, aes.key, aes.iv, true)]));
  }

  // * messages of a session

  private onMessage(session: Session, msgId: string, seqNo: number, body: Buffer) {
    const {dc} = this;
    if(body.readUInt32LE(0) === MSG_CONTAINER) {
      const reader = new TLReader(body);
      reader.int();
      for(let count = reader.int(); count > 0; --count) {
        const innerId = String(reader.ulong()), innerSeqNo = reader.int();
        if(BigInt(innerId) >= BigInt(msgId)) throw new Error('MTProto: a message is not older than its container');
        this.onMessage(session, innerId, innerSeqNo, reader.raw(reader.int()));
      }
      return;
    }

    if(session.seen.has(msgId)) {
      const answer = session.answers.get(msgId);
      if(answer) dc.send(session, answer, {isContent: true, isAnswer: true});
      else this.acknowledge(session, msgId);
      return;
    }
    session.seen.add(msgId);

    const message = new TLReader(body).object('!X');
    const reply = (answer: TLObject, isContent = false) => dc.send(session, writeObject(answer), {isContent, isAnswer: true});
    switch(message._) {
      case 'msgs_ack':
        message.msg_ids.forEach((id: string) => session.waiting.delete(String(id)));
        return;
      case 'ping':
      case 'ping_delay_disconnect':
        return reply({_: 'pong', msg_id: msgId, ping_id: message.ping_id});
      case 'http_wait':
        return;
      case 'msgs_state_req':
        return reply({_: 'msgs_state_info', req_msg_id: msgId, info: Buffer.from(message.msg_ids.map((id: string) => session.seen.has(String(id)) ? 4 : 1))});
      case 'msg_resend_req': {
        const ids: string[] = message.msg_ids.map(String);
        for(const id of ids) {
          const waiting = session.waiting.get(id);
          if(waiting) this.sendMessage(session, BigInt(id), waiting.seqNo, waiting.body);
        }
        if(ids.some((id) => !session.waiting.has(id))) {
          reply({_: 'msgs_state_info', req_msg_id: msgId, info: Buffer.from(ids.map((id) => session.waiting.has(id) ? 4 : 1))});
        }
        return;
      }
      case 'destroy_session':
        return reply({_: 'destroy_session_none', session_id: message.session_id});
      case 'get_future_salts':
        return this.answer(session, msgId, writeObject({_: 'future_salts', req_msg_id: msgId, now: dc.server.world.date, salts: []}));
      case 'rpc_drop_answer':
        return this.answer(session, msgId, writeObject({_: 'rpc_answer_unknown'}));
      case 'destroy_auth_key':
        dc.forgetKeys((key) => key === session.key);
        return reply({_: 'destroy_auth_key_ok'});
    }

    if(!getMethodType(message._)) throw new Error('MTProto: not for a server: ' + message._);
    this.acknowledge(session, msgId);
    const running = this.call(session, msgId, message).catch((err) => {
      dc.fail(err);
      return false;
    });
    session.running.set(msgId, running);
  }

  private acknowledge(session: Session, msgId: string) {
    this.dc.send(session, writeObject({_: 'msgs_ack', msg_ids: [msgId]}), {isContent: false});
  }

  private answer(session: Session, msgId: string, body: Buffer, twice?: boolean) {
    const packed = body.length >= GZIP_FROM ? gzipPack(body) : body;
    const result = new TLWriter().int(RPC_RESULT).long(msgId).raw(packed).finish();
    session.answers.set(msgId, result);
    this.dc.send(session, result, {isContent: true, isAnswer: true, twice});
  }

  /** Whether it was done with no error: `invokeAfterMsg` waits for that */
  private async call(session: Session, msgId: string, message: TLObject): Promise<boolean> {
    const {dc} = this;
    const {key} = session;
    let query = message, wantsUpdates = true;
    const after: string[] = [];
    for(; query.query?._; query = query.query) {
      if(query._ === 'invokeWithLayer') {
        if(query.layer !== LAYER) dc.fail(`The client speaks layer ${query.layer}, the simulator ${LAYER}`);
      } else if(query._ === 'initConnection') key.isInited = true;
      else if(query._ === 'invokeWithoutUpdates') wantsUpdates = false;
      else if(query._ === 'invokeAfterMsg') after.push(String(query.msg_id));
      else if(query._ === 'invokeAfterMsgs') after.push(...query.msg_ids.map(String));
    }

    const {_: method, ...params} = query;
    const api = dc.apiOf(key);
    const refuse = (code: number, type: string) => {
      dc.log('<-', method, code, type);
      this.answer(session, msgId, writeObject({_: 'rpc_error', error_code: code, error_message: type}));
      return false;
    };

    const results = await Promise.all(after.map((id) => session.running.get(id) ?? true));
    if(results.includes(false)) return refuse(400, 'MSG_WAIT_FAILED');

    dc.calls.push({method, params, userId: api.userId, connection: this});
    dc.log('->', this.dcId, this.type, method, params);
    const isBinding = method === 'auth.bindTempAuthKey';
    if(!isBinding) {
      if(key.isTemp && !key.perm) return refuse(401, 'AUTH_KEY_PERM_EMPTY');
      if(!key.isInited) return refuse(400, 'CONNECTION_NOT_INITED');
    }

    // taken only now: a request refused above would have used it up for nothing
    const fault = dc.faults.takeCall(method);
    if(fault && 'error' in fault) return refuse(fault.error.code, fault.error.type);

    if(!isBinding && wantsUpdates && this.type === 'client' && this.dcId === HOME_DC) dc.receiveUpdates(session);

    let body: Buffer | undefined, isDone = true;
    try {
      const result = isBinding ? this.bind(session, msgId, params) || raise(400, 'ENCRYPTED_MESSAGE_INVALID') : api.invoke(method, params);
      body = dc.encode(() => writeResult(result, getMethodType(method)!));
      dc.log('<-', method, result?._ ?? result);
    } catch(err) {
      if(!(err instanceof SimError)) dc.fail(err);
      else {
        isDone = false;
        body = writeObject({_: 'rpc_error', error_code: err.code, error_message: err.type});
        dc.log('<-', method, err.code, err.type);
      }
    }

    if(!body) return refuse(500, 'SIMULATOR_FAILED');
    if(fault && 'loseAnswer' in fault) {
      session.connection?.socket.terminate();
      session.connection = undefined;
    }

    const answer = () => this.answer(session, msgId, body, !!fault && 'answerTwice' in fault);
    if(fault && 'answerAfter' in fault) setTimeout(answer, fault.answerAfter);
    else answer();
    return isDone;
  }

  /** https://core.telegram.org/method/auth.bindTempAuthKey */
  private bind(session: Session, msgId: string, params: Params) {
    const permId = Buffer.alloc(8);
    permId.writeBigInt64LE(BigInt(params.perm_auth_key_id));
    const perm = this.dc.findKey(permId.toString('hex'));
    const encrypted = Buffer.from(params.encrypted_message);
    if(!perm || perm.isTemp || !session.key.isTemp || !encrypted.subarray(0, 8).equals(permId)) return false;

    const msgKey = encrypted.subarray(8, 24), aes = legacyAes(perm.key, msgKey);
    const data = ige(encrypted.subarray(24), aes.key, aes.iv, false);
    const reader = new TLReader(data);
    reader.raw(16);
    const innerId = String(reader.ulong());
    reader.int();
    const length = reader.int();
    if(length < 0 || length > reader.left || !sha1(data.subarray(0, 32 + length)).subarray(4).equals(msgKey)) return false;

    const inner = reader.object('BindAuthKeyInner');
    const asHex = (value: string | number) => {
      const bytes = Buffer.alloc(8);
      bytes.writeBigInt64LE(BigInt(value));
      return bytes.toString('hex');
    };
    const isRight = innerId === msgId && asHex(inner.temp_auth_key_id) === session.key.id && asHex(inner.temp_session_id) === session.id &&
      asHex(inner.perm_auth_key_id) === perm.id && String(inner.nonce) === String(params.nonce) && inner.expires_at === params.expires_at;
    if(isRight) session.key.perm = perm;
    return isRight;
  }

  // * the key exchange: https://core.telegram.org/mtproto/auth_key

  private onPlain(packet: Buffer) {
    const reader = new TLReader(packet);
    reader.raw(16);
    const length = reader.int();
    if(length !== reader.left) throw new Error('Key exchange: bad length ' + length);
    const answer = this.exchange(reader.object('!X'));
    const body = writeObject(answer);
    this.sendPacket(new TLWriter().long(0).long(this.dcMessageId()).int(body.length).raw(body).finish());
  }

  private dcMessageId() {
    return BigInt(this.dc.server.world.date) << BigInt(32) | BigInt(1);
  }

  private exchange(request: TLObject): TLObject {
    const nonce: Buffer = request.nonce;
    const id = nonce.toString('hex');
    if(request._ === 'req_pq_multi') {
      const serverNonce = randomBytes(16);
      this.dc.exchanges.set(id, {nonce, serverNonce});
      return {_: 'resPQ', nonce, server_nonce: serverNonce, pq: PQ, server_public_key_fingerprints: [FINGERPRINT]};
    }

    const state = this.dc.exchanges.get(id);
    const {dc} = this;
    if(!state || !state.serverNonce.equals(request.server_nonce)) throw new Error('Key exchange: unknown nonces');
    const {serverNonce} = state;

    if(request._ === 'req_DH_params') {
      if(!Buffer.from(request.p).equals(P) || !Buffer.from(request.q).equals(Q) || BigInt(request.public_key_fingerprint) !== FINGERPRINT) {
        throw new Error('Key exchange: wrong p, q or RSA key');
      }

      const inner = readInnerData(Buffer.from(request.encrypted_data));
      if(!inner.nonce.equals(nonce) || !inner.server_nonce.equals(serverNonce)) throw new Error('Key exchange: wrong nonces inside');
      if(Math.abs(inner.dc) !== this.dcId) throw new Error(`Key exchange: for DC ${inner.dc} at DC ${this.dcId}`);
      const newNonce: Buffer = inner.new_nonce;
      const a = sha1(newNonce, serverNonce), b = sha1(serverNonce, newNonce), c = sha1(newNonce, newNonce);
      state.newNonce = newNonce;
      state.isTemp = inner._ === 'p_q_inner_data_temp_dc';
      state.expiresAt = state.isTemp ? dc.server.world.date + inner.expires_in : undefined;
      state.aes = {key: Buffer.concat([a, b.subarray(0, 12)]), iv: Buffer.concat([b.subarray(12, 20), c, newNonce.subarray(0, 4)])};
      state.dh = startExchange();
      const answer = writeObject({
        _: 'server_DH_inner_data', nonce, server_nonce: serverNonce, g: state.dh.g, dh_prime: state.dh.prime, g_a: state.dh.gA, server_time: dc.server.world.date
      });
      const withHash = Buffer.concat([sha1(answer), answer]);
      const padded = Buffer.concat([withHash, randomBytes((16 - withHash.length % 16) % 16)]);
      return {_: 'server_DH_params_ok', nonce, server_nonce: serverNonce, encrypted_answer: ige(padded, state.aes.key, state.aes.iv, true)};
    }

    if(request._ !== 'set_client_DH_params' || !state.dh || !state.aes || !state.newNonce) throw new Error('Key exchange: out of order: ' + request._);
    if(state.done) return state.done;
    const data = ige(Buffer.from(request.encrypted_data), state.aes.key, state.aes.iv, false);
    const reader = new TLReader(data.subarray(20));
    const inner = reader.object('Client_DH_Inner_Data');
    if(!sha1(data.subarray(20, 20 + reader.offset)).equals(data.subarray(0, 20))) throw new Error('Key exchange: wrong hash of the client data');
    const key = state.dh.finish(inner.g_b);
    const salt = Buffer.from(state.newNonce.subarray(0, 8).map((byte, idx) => byte ^ serverNonce[idx]));
    dc.addKey(key, this.dcId, salt, state.expiresAt);
    return state.done = {
      _: 'dh_gen_ok', nonce, server_nonce: serverNonce, new_nonce_hash1: sha1(state.newNonce, Buffer.from([1]), sha1(key).subarray(0, 8)).subarray(4)
    };
  }
}

// the example of the MTProto documentation
const PQ = Buffer.from('17ed48941a08f981', 'hex');
const P = Buffer.from('494c553b', 'hex');
const Q = Buffer.from('53911073', 'hex');

const fromBase64Url = (value: string) => Buffer.from(value, 'base64url');

const RSA_MODULUS = fromBase64Url(RSA_KEY.n);
const FINGERPRINT = toLong(sha1(new TLWriter().bytes(RSA_MODULUS).bytes(fromBase64Url(RSA_KEY.e)).finish()).subarray(12));

/** RSA_PAD undone: https://core.telegram.org/mtproto/auth_key#41-rsa-paddata-server-public-key-mentioned-above-is-implemented-as-follows */
function readInnerData(encrypted: Buffer) {
  const data = rsaDecrypt(RSA_KEY, encrypted);
  const aesEncrypted = data.subarray(32), hash = sha256(aesEncrypted);
  const tempKey = Buffer.from(data.subarray(0, 32).map((byte, idx) => byte ^ hash[idx]));
  const withHash = ige(aesEncrypted, tempKey, Buffer.alloc(32), false);
  const padded = Buffer.from(withHash.subarray(0, 192)).reverse();
  if(!sha256(tempKey, padded).equals(withHash.subarray(192))) throw new Error('Key exchange: wrong hash of the inner data');
  return new TLReader(padded).object('P_Q_inner_data');
}
