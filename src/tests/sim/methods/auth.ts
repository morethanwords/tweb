import {KNOWN_DH_PRIME_HEX} from '../../../lib/crypto/dhPrime.ts';
import {digits, findByPhone, raise, type Account} from '../world.ts';
import {defineMethods, definePublicMethods, type MethodContext, type Params, type SimServer, type SimSession} from '../server.ts';
import {toHex} from '../media.ts';
import {newId} from './users.ts';

const CODE = '12345';
const LOGIN_TOKEN_LIFETIME = 30;
const DH_PRIME = Uint8Array.from(KNOWN_DH_PRIME_HEX.match(/../g)!, (byte) => parseInt(byte, 16));

type Authorization = {
  hash: string,
  date: number,
  /** the authorization whose exported bytes signed this key in: another DC of the same device */
  parent?: SimSession
};
type LoginToken = {session: SimSession, expires: number, exceptIds: number[], userId?: number};

const codesOf = (server: SimServer) => server.feature('loginCodes', () => new Map<string, string>());
const tokensOf = (server: SimServer) => server.feature('loginTokens', () => new Map<string, LoginToken>());
const exportsOf = (server: SimServer) => server.feature('exportedAuthorizations', () => new Map<string, {userId: number, parent: SimSession}>());

/** Every session a user is signed in with has one, those a test has connected without a sign-in too */
function authorizationOf(server: SimServer, session: SimSession): Authorization {
  const all = server.feature('authorizations', () => new Map<SimSession, Authorization>());
  if(!all.has(session)) all.set(session, {hash: server.randomLong(), date: server.world.date});
  return all.get(session)!;
}

function deviceOf(server: SimServer, session: SimSession): SimSession {
  const {parent} = authorizationOf(server, session);
  return parent ? deviceOf(server, parent) : session;
}

function forget(server: SimServer, session: SimSession) {
  session.userId = 0;
  server.feature('authorizations', () => new Map<SimSession, Authorization>()).delete(session);
}

function signIn({server, world, session}: MethodContext, userId: number, parent?: SimSession) {
  if(session.userId) forget(server, session);
  session.userId = userId;
  const authorization = authorizationOf(server, session);
  Object.assign(authorization, {date: world.date, parent});
  if(!parent) world.push(userId, {_: 'updateNewAuthorization', pFlags: {}, hash: authorization.hash});
  return {_: 'auth.authorization', pFlags: {}, user: world.renderUser(userId, userId)};
}

function assertNoPassword(account: Account) {
  if(account.password) raise(401, 'SESSION_PASSWORD_NEEDED');
}

function sentCode({server}: MethodContext, phone: string) {
  const hash = toHex(server.randomBytes(9));
  codesOf(server).set(hash, digits(phone));
  return {_: 'auth.sentCode', pFlags: {}, type: {_: 'auth.sentCodeTypeApp', length: CODE.length}, phone_code_hash: hash};
}

function assertCodeSent({server}: MethodContext, params: Params) {
  if(!params.phone_code_hash) raise(400, 'PHONE_CODE_HASH_EMPTY');
  if(codesOf(server).get(params.phone_code_hash) !== digits(params.phone_number)) raise(400, 'PHONE_CODE_EXPIRED');
}

function readLoginToken({server, world}: MethodContext, token: Uint8Array): LoginToken {
  const found = tokensOf(server).get(toHex(token)) ?? raise(400, 'AUTH_TOKEN_INVALIDX');
  if(found.userId === undefined && found.expires <= world.date) raise(400, 'AUTH_TOKEN_EXPIRED');
  return found;
}

function acceptedLogin(context: MethodContext, token: string, userId: number) {
  assertNoPassword(context.world.account(userId));
  tokensOf(context.server).delete(token);
  return {_: 'auth.loginTokenSuccess', authorization: signIn(context, userId)};
}

/** The sessions of the user's other devices */
function otherSessions({server, session, userId}: MethodContext) {
  const device = deviceOf(server, session);
  return [...server.sessions].filter((other) => other.userId === userId && deviceOf(server, other) !== device);
}

definePublicMethods({
  'auth.sendCode': (context, params) => {
    if(digits(params.phone_number).length < 5) raise(400, 'PHONE_NUMBER_INVALID');
    return sentCode(context, params.phone_number);
  },

  'auth.resendCode': (context, params) => {
    assertCodeSent(context, params);
    codesOf(context.server).delete(params.phone_code_hash);
    return sentCode(context, params.phone_number);
  },

  'auth.cancelCode': (context, params) => {
    assertCodeSent(context, params);
    return codesOf(context.server).delete(params.phone_code_hash);
  },

  'auth.signIn': (context, params) => {
    assertCodeSent(context, params);
    if(!params.phone_code) raise(400, 'PHONE_CODE_EMPTY');
    if(params.phone_code !== CODE) raise(400, 'PHONE_CODE_INVALID');
    const account = findByPhone(context.world, params.phone_number);
    // the hash is still needed: auth.signUp proves the number with it
    if(!account) return {_: 'auth.authorizationSignUpRequired', pFlags: {}};
    assertNoPassword(account);
    codesOf(context.server).delete(params.phone_code_hash);
    return signIn(context, account.id);
  },

  'auth.signUp': (context, params) => {
    assertCodeSent(context, params);
    if(!params.first_name.trim()) raise(400, 'FIRSTNAME_INVALID');
    if(findByPhone(context.world, params.phone_number)) raise(400, 'PHONE_NUMBER_OCCUPIED');
    codesOf(context.server).delete(params.phone_code_hash);
    const {id} = context.world.addAccount({
      id: newId(context.world.accounts, 1001), firstName: params.first_name, lastName: params.last_name || undefined, phone: digits(params.phone_number)
    });
    return signIn(context, id);
  },

  'auth.exportLoginToken': (context, params) => {
    const {server, session, world} = context;
    const tokens = tokensOf(server);
    for(const [token, {session: asker, userId, expires}] of tokens) {
      if(asker === session && userId !== undefined) return acceptedLogin(context, token, userId);
      if(expires <= world.date) tokens.delete(token);
    }

    const token = server.randomBytes(32);
    const expires = world.date + LOGIN_TOKEN_LIFETIME;
    tokens.set(toHex(token), {session, expires, exceptIds: (params.except_ids ?? []).map(Number)});
    return {_: 'auth.loginToken', expires, token};
  },

  'auth.importLoginToken': (context, params) => {
    const {expires, userId} = readLoginToken(context, params.token);
    return userId === undefined ? {_: 'auth.loginToken', expires, token: params.token} : acceptedLogin(context, toHex(params.token), userId);
  },

  'auth.importAuthorization': (context, params) => {
    const key = toHex(params.bytes);
    const exported = exportsOf(context.server).get(key);
    if(!exported || exported.userId !== +params.id) return raise(400, 'AUTH_BYTES_INVALID');
    exportsOf(context.server).delete(key);
    return signIn(context, exported.userId, exported.parent);
  }
});

defineMethods({
  'auth.acceptLoginToken': (context, params) => {
    const {server, userId} = context;
    const token = readLoginToken(context, params.token);
    if(token.userId !== undefined) raise(400, 'AUTH_TOKEN_ALREADY_ACCEPTED');
    if(token.exceptIds.includes(userId)) raise(400, 'AUTH_TOKEN_EXCEPTION');
    token.userId = userId;
    // the one who shows the code has no account yet, so nothing but its session tells where to send it
    token.session.deliver([{_: 'updateLoginToken'}]);
    return renderAuthorization(server, token.session, authorizationOf(server, token.session).hash);
  },

  'auth.exportAuthorization': ({server, session, userId}) => {
    const bytes = server.randomBytes(128);
    exportsOf(server).set(toHex(bytes), {userId, parent: session});
    return {_: 'auth.exportedAuthorization', id: userId, bytes};
  },

  'auth.logOut': ({server, session}) => {
    forget(server, session);
    return {_: 'auth.loggedOut', pFlags: {}};
  },

  'account.getAuthorizations': (context) => {
    const {server, session} = context;
    const devices = otherSessions(context).filter((other) => !authorizationOf(server, other).parent);
    const current: any = renderAuthorization(server, deviceOf(server, session), '0');
    current.pFlags.current = true;
    return {
      _: 'account.authorizations', authorization_ttl_days: 180,
      authorizations: [current, ...devices.map((other) => renderAuthorization(server, other, authorizationOf(server, other).hash))]
    };
  },

  'account.resetAuthorization': (context, params) => {
    const {server} = context;
    const others = otherSessions(context);
    const device = others.find((other) => authorizationOf(server, other).hash === String(params.hash)) ?? raise(400, 'HASH_INVALID');
    others.filter((other) => deviceOf(server, other) === device).forEach((other) => forget(server, other));
    return true;
  },

  'auth.resetAuthorizations': (context) => {
    otherSessions(context).forEach((other) => forget(context.server, other));
    return true;
  },

  'account.getPassword': ({server}) => ({
    _: 'account.password', pFlags: {},
    new_algo: {
      _: 'passwordKdfAlgoSHA256SHA256PBKDF2HMACSHA512iter100000SHA256ModPow', salt1: server.randomBytes(8), salt2: server.randomBytes(16),
      g: 3, p: DH_PRIME
    },
    new_secure_algo: {_: 'securePasswordKdfAlgoPBKDF2HMACSHA512iter100000', salt: server.randomBytes(8)},
    secure_random: server.randomBytes(256)
  })
});

function renderAuthorization(server: SimServer, session: SimSession, hash: string) {
  const {date} = authorizationOf(server, session);
  return {
    _: 'authorization', pFlags: {}, hash, device_model: 'Simulator', platform: 'Web', system_version: '1', api_id: 1, app_name: 'Telegram Web',
    app_version: '1', date_created: date, date_active: server.world.date, ip: '127.0.0.1', country: 'Nowhere', region: ''
  };
}
