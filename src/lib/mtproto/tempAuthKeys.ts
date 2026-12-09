import type {logger} from '@lib/logger';
import type {TimeManager} from '@lib/mtproto/timeManager';
import type MTPNetworker from '@lib/mtproto/networker';
import type MTTransport from '@lib/mtproto/transports/transport';
import {MTAuthKey} from '@lib/mtproto/authKey';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import bytesToHex from '@helpers/bytes/bytesToHex';
import makeError from '@helpers/makeError';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';

// * the lifetime asked for a temporary key (tdesktop asks the same)
export const TEMP_AUTH_KEY_EXPIRES_IN = 86400;
// * making, binding and introducing a key, all over one connection
const MAKE_TIMEOUT = 30000;
// * how long a key that is asked for waits for the one made beside a new permanent key (Authorizer.prepareTemp) to be
// * ready, before its own connection makes one: it is waited for on top of the connection's own budget
export const PREPARED_TEMP_GRACE = 1500;
const MAX_RETRY_DELAY = 16000;
// * a kept key with less than this left is not worth picking up: a fresh one is made instead
const RESTORE_MIN_LIFETIME = 10 * 60;

// * What is kept of a temporary key between runs, next to the permanent key it is bound to: the
// * handshake, the binding and the introduction cost a cold start ~1.4 s otherwise. It weakens
// * forward secrecy for the key's own lifetime only, and only for someone who both recorded the
// * traffic inside TLS and later took the stored permanent key as well - the server side, whose
// * long-lived keys PFS is mostly about, is untouched.
export type StoredTempAuthKey = {
  key: string, // hex
  salt: string, // hex
  expiresAt: number,
  permKeyId: string // hex - the permanent key it is bound to
};

export type TempAuthKeysOptions = {
  permAuthKey: MTAuthKey,
  timeManager: TimeManager,
  log: ReturnType<typeof logger>,
  // * a connection of its own for every key: the plain handshake and the binding go over it
  createTransport: () => MTTransport,
  authTemp: (transport: MTTransport, expiresIn: number) => Promise<{authKey?: MTAuthKey, serverSalt?: Uint8Array}>,
  // * a networker for one job, out of the pool: no status, no updates
  createNetworker: (options: {authKey: MTAuthKey, permAuthKey: MTAuthKey}) => MTPNetworker,
  // * the key kept from an earlier run, and keeping the current one (`undefined` drops it)
  load?: () => Promise<StoredTempAuthKey>,
  store?: (stored: StoredTempAuthKey) => void,
  // * a binding refused as unreadable: whether the server still knows the permanent key - a forgotten one is made
  // * anew, and handed over by `setPermAuthKey`
  checkPermAuthKey?: (permAuthKey: MTAuthKey) => Promise<void>
};

/**
 * Perfect Forward Secrecy for one DC (or its media cluster) of one account:
 * the temporary key every networker there talks over, bound to the
 * permanent one.
 *
 * A key is made, bound (auth.bindTempAuthKey) and introduced with
 * initConnection over a connection and a session of its own, so networkers
 * only ever see ready keys. A new one is made once the current one expires or
 * the server forgets it (-404) or its binding (AUTH_KEY_PERM_EMPTY), and the
 * networkers move to it. The current key is kept (see StoredTempAuthKey) and
 * picked up again by the next run while it lasts.
 */
export default class TempAuthKeys {
  private authKey: MTAuthKey;
  private making: Promise<void>;
  private networkers: Set<MTPNetworker> = new Set();
  private failures = 0;
  private restored: boolean;
  private log: ReturnType<typeof logger>;

  constructor(private options: TempAuthKeysOptions) {
    this.log = options.log;
  }

  public attach(networker: MTPNetworker) {
    this.networkers.add(networker);
  }

  public detach(networker: MTPNetworker) {
    this.networkers.delete(networker);
  }

  /**
   * The DC's permanent key was made anew: the next keys are bound to it.
   */
  public setPermAuthKey(permAuthKey: MTAuthKey) {
    this.options.permAuthKey = permAuthKey;
  }

  public isUsable(authKey: MTAuthKey) {
    return !!authKey && !authKey.invalid && this.options.timeManager.getServerTime() < authKey.expiresAt;
  }

  /**
   * The ready key to talk over, if there is one; otherwise the next one is
   * being made.
   */
  public getAuthKey() {
    if(this.isUsable(this.authKey)) {
      return this.authKey;
    }

    this.authKey = undefined;
    this.making ??= this.make().finally(() => {
      this.making = undefined;
    });
  }

  /**
   * The server knows nothing of `authKey` or of its binding anymore.
   */
  public invalidate(authKey: MTAuthKey) {
    if(!authKey || authKey.invalid) {
      return;
    }

    this.log.warn('temporary auth key is gone', bytesToHex(authKey.id));
    authKey.invalid = true;
    if(authKey === this.authKey) {
      this.options.store?.(undefined);
    }

    this.getAuthKey();
  }

  private adopt(authKey: MTAuthKey) {
    this.authKey = authKey;
    this.log('temporary auth key is ready', bytesToHex(authKey.id), authKey.expiresAt);
    // * the waiting networkers go on over it
    this.networkers.forEach((networker) => networker.scheduleRequest());
  }

  // * The key an earlier run kept, if it is still bound to this permanent key and lasts a while
  private async restore() {
    try {
      const stored = await this.options.load?.();
      if(!stored) {
        return;
      }

      const lifetime = stored.expiresAt - this.options.timeManager.getServerTime();
      if(stored.permKeyId !== bytesToHex(this.options.permAuthKey.id) || lifetime < RESTORE_MIN_LIFETIME) {
        this.options.store?.(undefined);
        return;
      }

      const authKey = await MTAuthKey.fromKey(bytesFromHex(stored.key));
      authKey.expiresAt = stored.expiresAt;
      authKey.serverSalt = bytesFromHex(stored.salt);
      return authKey;
    } catch(err) {
      this.log.error('can\'t restore temporary auth key', err);
    }
  }

  private async make() {
    if(!this.restored) {
      this.restored = true;
      const authKey = await this.restore();
      if(authKey) {
        this.adopt(authKey);
        return;
      }
    }

    for(;;) {
      const {permAuthKey} = this.options;
      try {
        const authKey = await this.makeOne(permAuthKey);
        this.failures = 0;
        this.adopt(authKey);
        this.options.store?.({
          key: bytesToHex(authKey.key),
          salt: bytesToHex(authKey.serverSalt),
          expiresAt: authKey.expiresAt,
          permKeyId: bytesToHex(permAuthKey.id)
        });
        return;
      } catch(err) {
        // * refused as unreadable: what every binding to a permanent key the server has forgotten gets (tdlib
        // * checks the key then, tdesktop drops it). One made anew is bound to at once
        if((err as ApiError)?.type === 'ENCRYPTED_MESSAGE_INVALID' && this.options.checkPermAuthKey) {
          if(this.options.permAuthKey === permAuthKey) {
            await this.options.checkPermAuthKey(permAuthKey).catch((err) => {
              this.log.error('can\'t check the permanent auth key', err);
            });
          }

          if(this.options.permAuthKey !== permAuthKey) {
            this.failures = 0;
            continue;
          }
        }

        const delay = Math.min(MAX_RETRY_DELAY, 1000 * 2 ** this.failures++);
        this.log.error('can\'t make temporary auth key, retrying in', delay, err);
        await pause(delay);
      }
    }
  }

  private async makeOne(permAuthKey: MTAuthKey) {
    const {options} = this;
    const transport = options.createTransport();
    let networker: MTPNetworker;

    const make = async() => {
      const {authKey, serverSalt} = await options.authTemp(transport, TEMP_AUTH_KEY_EXPIRES_IN);
      authKey.serverSalt = serverSalt;
      networker = options.createNetworker({authKey, permAuthKey});
      networker.changeTransport(transport);

      if(!(await networker.bindTempAuthKey())) {
        throw makeError('BIND_FAILED');
      }

      // * the client info has to be given again after every binding
      await networker.wrapApiCall('help.getNearestDc');
      return authKey;
    };

    try {
      const authKey = await withTimeout(make(), MAKE_TIMEOUT + PREPARED_TEMP_GRACE);
      if(!authKey) {
        throw makeError('TIMEOUT');
      }

      return authKey;
    } finally {
      // * the networker takes its connection down with it
      (networker ?? transport).destroy();
    }
  }
}
