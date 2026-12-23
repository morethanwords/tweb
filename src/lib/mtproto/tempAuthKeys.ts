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
const MAKE_TIMEOUT = 30000;
// how long a key that is asked for waits for the one made beside a new permanent key (Authorizer.prepareTemp), on top of the connection's own budget
export const PREPARED_TEMP_GRACE = 1500;
const MAX_RETRY_DELAY = 16000;
const RESTORE_MIN_LIFETIME = 10 * 60;

// What is kept of a temporary key between runs, next to its permanent key: the handshake, binding and introduction cost a cold start ~1.4 s otherwise. Weakens forward secrecy for the key's own lifetime only, and only against someone who both recorded the traffic inside TLS and later took the stored permanent key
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
  createTransport: () => MTTransport,
  authTemp: (transport: MTTransport, expiresIn: number) => Promise<{authKey?: MTAuthKey, serverSalt?: Uint8Array}>,
  createNetworker: (options: {authKey: MTAuthKey, permAuthKey: MTAuthKey}) => MTPNetworker,
  load?: () => Promise<StoredTempAuthKey>,
  store?: (stored: StoredTempAuthKey) => void,
  // a binding refused as unreadable: whether the server still knows the permanent key - a forgotten one is made anew, and handed over by `setPermAuthKey`
  checkPermAuthKey?: (permAuthKey: MTAuthKey) => Promise<void>
};

// Each key is negotiated, bound and introduced in its own session before any networker can use it.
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

  public setPermAuthKey(permAuthKey: MTAuthKey) {
    this.options.permAuthKey = permAuthKey;
  }

  public isUsable(authKey: MTAuthKey) {
    return !!authKey && !authKey.invalid && this.options.timeManager.getServerTime() < authKey.expiresAt;
  }

  public getAuthKey() {
    if(this.isUsable(this.authKey)) {
      return this.authKey;
    }

    this.authKey = undefined;
    this.making ??= this.make().finally(() => {
      this.making = undefined;
    });
  }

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
    this.networkers.forEach((networker) => networker.scheduleRequest());
  }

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
        // refused as unreadable: what every binding to a permanent key the server has forgotten gets (tdlib checks the key then, tdesktop drops it). One made anew is bound to at once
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
      (networker ?? transport).destroy();
    }
  }
}
