// @vitest-environment ./src/tests/domEnv.ts
import {walletFunds as funds} from '@/tests/helpers/walletFunds';
import type {WalletCustodyRecord} from '@lib/wallet/vault';
import type {WalletStatus} from '@appManagers/appWalletManager';
import bytesToHex from '@helpers/bytes/bytesToHex';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import base64ToBytes from '@helpers/string/base64ToBytes';
import bytesToBase64 from '@helpers/bytes/bytesToBase64';
import crc32, {crc32c} from '@helpers/number/crc32';
import {
  backupQuizIndexes,
  BACKUP_WRITE_DOWN_DELAY,
  breakRotationSignature,
  EMULATE_TRACE_ENDPOINT,
  emulateTraceRequest,
  isBackupWriteDownTooQuick,
  isRecordSigningFor,
  isRotationFeeCovered,
  isRotationJournalAuthoritative,
  isRotationSubmissionUnknown,
  makeRotationQuote,
  parseEmulatedTrace,
  promoteRotationRecord,
  rotationErrorType,
  rotationSnapshotVerdict,
  settleAwaitingServerKey
} from '@lib/wallet/rotation';
import AppWalletManager from '@appManagers/appWalletManager';
import {
  TON_EXAMPLE_BOUNCEABLE,
  TON_EXAMPLE_NON_BOUNCEABLE,
  TON_EXAMPLE_RAW,
  TON_OTHER_ADDRESS
} from '@/tests/helpers/tonAddresses';

const fake = vi.hoisted(() => {
  const ADDRESS = 'UQA8RRt6mUoTcShtSDlxDvF1SX6Femu9dMCB-ZTK3uQ-aU_k';
  const NOW = 1_800_000_000;
  const SIGNED_ROTATION = 'te6ccgEBAwEA2wABRYgAZ4xQk4U3opHAuJR05zBkP9ox03AUWUCLZzGptmq5eCIMAQHgb3k9gvcbRTBHo0i1Tf6H7+uEc/sWCnBvso+EvWulcg3Sln/+t8K1TbV3ZY0GMfu9SzGLZbD2mX2i7watvgPTB/u6mch//3/9cQAAAAECAwTCrGFc4SyQlfUmZksQauBUlmtXR6JkHwvHYR18E+fdLQIAgMaXjUHo2b8/kzmLv2VlyZq9CkIyoIsmPjPooy9ulySPlJzma5y5fVXX2hgk+42rJJWOyIv9orOu0TaS7uFk8Ac=';
  const words = (prefix: string) => Array.from({length: 24}, (_, i) => prefix + i);
  const OLD_WORDS = words('old');
  const NEW_WORDS = [...OLD_WORDS.slice(0, 12), ...words('new').slice(12)];

  const key = (list: string[]) => {
    const text = list.join(' ');
    const out = new Array<number>(32);
    for(let i = 0; i < 32; ++i) {
      let value = i * 31;
      for(let j = 0; j < text.length; ++j) value = (value * 33 + text.charCodeAt(j) + i) % 251;
      out[i] = value;
    }

    return out;
  };
  const anchorOf = (list: string[]) => key(list.slice(0, 12));
  const signingOf = (list: string[]) => list.length === 24 ? key(list.slice(12)) : anchorOf(list);

  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();

  type Secrets = {
    read: (request: any) => Promise<Uint8Array>,
    store: (request: any) => Promise<void>,
    delete: (ref: {value: string}) => Promise<void>
  };

  const engine = {
    sendBoc: vi.fn(),
    send: vi.fn(),
    previewSend: vi.fn(),
    resolvePending: vi.fn(),
    prepared: [] as any[]
  };

  class BrowserPlatformHost {
    public secrets: Secrets;
    constructor(options: {secrets: Secrets}) {
      this.secrets = options.secrets;
    }
  }

  const readWords = async(host: BrowserPlatformHost, secretRef: {value: string}) => {
    const bytes = await host.secrets.read({secretRef, reason: 'signTransfer', prompt: ''});
    return textDecoder.decode(bytes).split(' ');
  };

  const module = {
    initializeWalletEngine: async() => {},
    convertTonAddress: vi.fn(async(address: string) => {
      if(address.startsWith('bad:')) throw new Error('invalid address');
      return address;
    }),
    detectMnemonicSchemes: async() => ['rotation'],
    BrowserPlatformHost,
    WalletLifecycle: {
      create: async(host: BrowserPlatformHost) => ({
        importWallet: async(request: {recordId: string, network: string, recoveryWords: string[]}) => {
          const secretRef = {value: 'secret:' + request.recordId};
          await host.secrets.store({secretRef, bytes: Array.from(textEncoder.encode(request.recoveryWords.join(' '))), requireUserPresence: false});
          return {recordId: request.recordId, address: ADDRESS, publicKey: anchorOf(request.recoveryWords), network: request.network, secretRef};
        },
        deleteWallet: (descriptor: any) => host.secrets.delete(descriptor.secretRef),
        signTonConnectProof: async(request: any) => ({
          publicKey: signingOf(await readWords(host, request.descriptor.secretRef)),
          signature: new Array(64).fill(1)
        }),
        revealRecoveryPhrase: async(descriptor: any) => ({phrase: (await readWords(host, descriptor.secretRef)).join(' ')}),
        close: () => {}
      })
    },
    WalletClient: {
      createStatusless: async(config: any, options: {platformHost: BrowserPlatformHost}) => ({
        config,
        prepareKeyRotation: async(request: {validUntil: number, messageKind: string}) => {
          await readWords(options.platformHost, config.localSecretRef);
          const prepared = {
            replacementRecoveryPhrase: {phrase: NEW_WORDS.join(' ')},
            newPublicKey: signingOf(NEW_WORDS),
            signedBoc: SIGNED_ROTATION,
            seqno: 7,
            validUntil: request.validUntil,
            messageKind: request.messageKind
          };
          engine.prepared.push(prepared);
          return prepared;
        },
        sendBoc: (request: any) => engine.sendBoc(request, config),
        send: (request: any) => engine.send(request, config),
        previewSend: (request: any) => engine.previewSend(request, config),
        resolvePending: () => engine.resolvePending(config),
        cancelSendPreview: async() => {},
        close: async() => {}
      })
    }
  };

  const disk = {
    secrets: new Map<string, Uint8Array>(),
    custody: undefined as WalletCustodyRecord | undefined,
    parked: new Map<string, WalletCustodyRecord>(),
    afterCustodyRead: undefined as (() => Promise<void>) | undefined
  };

  class WalletVaultLockedError extends Error {
    public type = 'WALLET_VAULT_LOCKED';
  }

  class WalletVault {
    public epoch = 0;

    public isUnlocked() {
      return true;
    }

    public async unlockSilently() {
      return true;
    }

    public async getKind() {
      return 'device';
    }

    public lock() {
      ++this.epoch;
    }

    public async storeSecret(ref: string, bytes: Uint8Array) {
      disk.secrets.set(ref, new Uint8Array(bytes));
    }

    public async readSecret(ref: string) {
      const bytes = disk.secrets.get(ref);
      if(!bytes) throw new Error('WALLET_SECRET_MISSING');
      return new Uint8Array(bytes);
    }

    public async deleteSecret(ref: string) {
      disk.secrets.delete(ref);
    }

    public async hasSecret(ref: string) {
      return disk.secrets.has(ref);
    }

    public async getCustody() {
      const record = disk.custody && structuredClone(disk.custody);
      const afterRead = disk.afterCustodyRead;
      disk.afterCustodyRead = undefined;
      await afterRead?.();
      return record;
    }

    public async saveCustody(record: WalletCustodyRecord) {
      disk.custody = structuredClone(record);
    }

    public async deleteCustody() {
      disk.custody = undefined;
    }

    public async parkCustody(record: WalletCustodyRecord) {
      disk.parked.set(record.recordId, structuredClone(record));
    }

    public async getParkedCustody(): Promise<WalletCustodyRecord[]> {
      return [...disk.parked.values()].map((record) => structuredClone(record));
    }

    public async deleteParkedCustody(recordId: string) {
      disk.parked.delete(recordId);
    }
  }

  const managers = {
    appWalletManager: {
      getStatus: vi.fn(),
      performToncenterRequest: vi.fn(),
      getProofChallenge: vi.fn(async() => ({_: 'wallet.proofChallenge', domain: 'telegram.org', payload: 'challenge', expires: 2e9})),
      disableBackup: vi.fn(),
      enableBackup: vi.fn(),
      getAddressFunds: vi.fn(),
      getAddressSigningKey: vi.fn()
    },
    timeManager: {
      getServerTime: vi.fn(async() => NOW)
    }
  };

  return {ADDRESS, NOW, SIGNED_ROTATION, OLD_WORDS, NEW_WORDS, anchorOf, signingOf, engine, module, disk, WalletVault, WalletVaultLockedError, managers};
});

vi.mock('@ton/wallet-engine', () => fake.module);
vi.mock('@lib/wallet/vault', async() => ({default: fake.WalletVault, WalletVaultLockedError: fake.WalletVaultLockedError, createWalletJournalStore: () => ({}),
  withTabsLock: (await vi.importActual<typeof import('@lib/wallet/vault')>('@lib/wallet/vault')).withTabsLock
}));
vi.mock('@lib/rootScope', () => ({default: {
  myId: 1,
  managers: fake.managers,
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => {}
}}));
vi.mock('@lib/wallet/engineHost', () => ({
  TONCENTER_BASE_URL: 'https://toncenter.com',
  WalletStatuslessHostImpl: class {
    public static made: {closed: boolean}[] = [];
    public closed = false;
    constructor(public managers?: unknown, public submission?: () => unknown) {
      (this.constructor as any).made.push(this);
    }

    public close() {
      this.closed = true;
    }
  }
}));

import WalletSession from '@lib/wallet/walletSession';
import rootScope from '@lib/rootScope';
import {WalletStatuslessHostImpl, WalletSubmission} from '@lib/wallet/engineHost';
import pause from '@helpers/schedulers/pause';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';

const hosts = () => (WalletStatuslessHostImpl as any).made as {closed: boolean, managers: unknown, submission?: () => WalletSubmission}[];
const routedNow = () => hosts().map((host) => host.submission?.()).filter((submission): submission is WalletSubmission => Boolean(submission));

const OLD_KEY = bytesToHex(fake.signingOf(fake.OLD_WORDS));
const NEW_KEY = bytesToHex(fake.signingOf(fake.NEW_WORDS));
const OLD_SECRET = 'secret:record-old';
const textEncoder = new TextEncoder();

function status(key: string, balance = '1720580000000', backup = true): WalletStatus {
  return {
    presence: 'ready',
    date: Date.now(),
    state: {
      _: 'walletState',
      pFlags: backup ? {backup_enabled: true, can_export_phrase: true} : {},
      address: fake.ADDRESS,
      public_key: bytesFromHex(key),
      balance
    }
  };
}

function trace(fee: string, account = fake.ADDRESS) {
  return JSON.stringify({
    trace: {tx_hash: 'root'},
    transactions: {
      root: {
        account,
        total_fees: fee,
        description: {aborted: false, compute_ph: {success: true, exit_code: 0}, action: {success: true, result_code: 0}}
      }
    }
  });
}

function newSession() {
  return new WalletSession(1 as UserId);
}

beforeEach(() => {
  vi.clearAllMocks();
  fake.engine.prepared.length = 0;
  fake.disk.secrets.clear();
  fake.disk.parked.clear();
  fake.disk.afterCustodyRead = undefined;
  fake.engine.resolvePending.mockReset().mockResolvedValue({phase: 'idle'});
  fake.engine.send.mockReset();
  fake.managers.timeManager.getServerTime.mockReset().mockImplementation(async() => fake.NOW);
  fake.managers.appWalletManager.getAddressFunds.mockReset();
  fake.disk.secrets.set(OLD_SECRET, textEncoder.encode(fake.OLD_WORDS.join(' ')));
  fake.disk.custody = {
    recordId: 'record-old',
    address: fake.ADDRESS,
    anchorKey: bytesToHex(fake.anchorOf(fake.OLD_WORDS)),
    signingKey: OLD_KEY,
    secretRef: OLD_SECRET,
    network: 'mainnet',
    date: 1
  };
  fake.managers.appWalletManager.getStatus.mockResolvedValue(status(OLD_KEY));
  fake.managers.appWalletManager.performToncenterRequest.mockResolvedValue(trace('4200000'));
  fake.managers.appWalletManager.disableBackup.mockImplementation(async() => status(NEW_KEY, undefined, false));
});

describe('quoting the update', () => {
  it('emulates a disarmed copy and never sends the signed update', async() => {
    const session = newSession();
    expect(await session.isRotationOffered(status(OLD_KEY))).toBe(true);
    expect(await session.quoteRotationFee(status(OLD_KEY))).toEqual({fee: '4200000', insufficient: false});

    const request = fake.managers.appWalletManager.performToncenterRequest.mock.calls[0][0];
    expect(request.endpoint).toBe('/api/emulate/v1/emulateTrace');
    const payload = JSON.parse(request.payload);
    expect(payload.ignore_chksig).toBe(true);
    expect(payload.boc).not.toBe(fake.SIGNED_ROTATION);
    expect(base64ToBytes(payload.boc).length).toBe(base64ToBytes(fake.SIGNED_ROTATION).length);
    expect(fake.engine.sendBoc).not.toHaveBeenCalled();
    expect(fake.engine.prepared[0].validUntil).toBe(fake.NOW + 120);
    expect(fake.disk.custody!.pendingRotation).toBeUndefined();
  });

  it('asks for a top-up when the balance does not cover the fee', async() => {
    const session = newSession();
    expect(await session.quoteRotationFee(status(OLD_KEY, '4199999'))).toEqual({fee: '4200000', insufficient: true});
  });

  it('refuses an emulation of another account', async() => {
    fake.managers.appWalletManager.performToncenterRequest.mockResolvedValue(trace('4200000', 'UQC5Yw1jHf6s6CTr5kn6XgGcAkCq3lWlDYDYp2Dz4TQYJ_cP'));
    await expect(newSession().quoteRotationFee(status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_QUOTE_FAILED'});
  });
});

async function prepare(session: WalletSession) {
  const quote = await session.quoteRotationFee(status(OLD_KEY));
  return session.prepareRotation(status(OLD_KEY), quote);
}

describe('sending the update', () => {
  it('keeps the new phrase pending until the chain confirms it, then makes it the record\'s', async() => {
    const session = newSession();
    expect(await prepare(session)).toEqual(fake.NEW_WORDS);

    let atBroadcast!: WalletCustodyRecord, routed!: WalletSubmission[];
    fake.engine.sendBoc.mockImplementation(async(request: any, config: any) => {
      atBroadcast = structuredClone(fake.disk.custody!);
      routed = routedNow();
      expect(config.recordId).toBe('record-old');
      expect(request.signedBoc).toBe(fake.SIGNED_ROTATION);
      expect(request.validUntil).toBe(fake.NOW + 300);
      return {operationId: request.operationId, phase: 'submitted'};
    });
    fake.engine.resolvePending.mockImplementation(async() => ({operationId: atBroadcast.pendingRotation!.operationId, phase: 'confirmed'}));

    await session.submitRotation(status(OLD_KEY));

    expect(atBroadcast.secretRef).toBe(OLD_SECRET);
    expect(atBroadcast.signingKey).toBe(OLD_KEY);
    expect(atBroadcast.pendingRotation).toMatchObject({newSigningKey: NEW_KEY, validUntil: fake.NOW + 300});
    expect(fake.engine.sendBoc.mock.calls[0][0].operationId).toBe(atBroadcast.pendingRotation!.operationId);
    expect(routed).toEqual([]);

    const record = fake.disk.custody!;
    expect(record).toMatchObject({
      recordId: atBroadcast.pendingRotation!.recordId,
      secretRef: atBroadcast.pendingRotation!.secretRef,
      signingKey: NEW_KEY,
      awaitingServerKey: OLD_KEY,
      rotatedSinceBackup: true
    });
    expect(record.pendingRotation).toBeUndefined();
    expect(fake.disk.secrets.has(OLD_SECRET)).toBe(false);
    expect(fake.disk.secrets.has(record.secretRef)).toBe(true);
    expect((await session.getMatchingRecord(status(OLD_KEY)))?.recordId).toBe(record.recordId);
    expect(await session.isRotationOffered(status(OLD_KEY))).toBe(false);

    await session.disableBackup(status(NEW_KEY));
    const args = fake.managers.appWalletManager.disableBackup.mock.calls[0][0];
    expect(bytesToHex(args.newPublicKey)).toBe(NEW_KEY);
    expect(args.proof._).toBe('walletOwnershipProof');
    expect(fake.disk.custody!.rotatedSinceBackup).toBeUndefined();
    expect(fake.disk.custody!.awaitingServerKey).toBeUndefined();
  });

  it('drops the new phrase when the provider refuses the update', async() => {
    const session = newSession();
    await prepare(session);
    fake.engine.sendBoc.mockRejectedValue(new Error('send failed: external message was not accepted'));

    await expect(session.submitRotation(status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_REFUSED'});
    expect(fake.disk.custody).toMatchObject({recordId: 'record-old', secretRef: OLD_SECRET, signingKey: OLD_KEY});
    expect(fake.disk.custody!.pendingRotation).toBeUndefined();
    expect([...fake.disk.secrets.keys()]).toEqual([OLD_SECRET]);
  });

  it('drops the new phrase when the chain lets the update expire', async() => {
    const session = newSession();
    await prepare(session);
    fake.engine.sendBoc.mockImplementation(async(request: any) => ({operationId: request.operationId, phase: 'submitted'}));
    fake.engine.resolvePending.mockImplementation(async() => ({operationId: fake.disk.custody!.pendingRotation!.operationId, phase: 'expired'}));

    await expect(session.submitRotation(status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_EXPIRED'});
    expect(fake.disk.custody!.pendingRotation).toBeUndefined();
    expect([...fake.disk.secrets.keys()]).toEqual([OLD_SECRET]);
  });

  it('refuses an update whose window has closed, and one the balance cannot pay for', async() => {
    const session = newSession();
    await prepare(session);
    fake.managers.timeManager.getServerTime.mockResolvedValueOnce(fake.NOW + 300);
    await expect(session.submitRotation(status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_EXPIRED'});

    await prepare(session);
    await expect(session.submitRotation(status(OLD_KEY, '1'))).rejects.toMatchObject({type: 'ROTATION_FEES'});
    expect(fake.engine.sendBoc).not.toHaveBeenCalled();
    expect(fake.disk.custody!.pendingRotation).toBeUndefined();
  });

  it('forgets a prepared update that is abandoned', async() => {
    const session = newSession();
    await prepare(session);
    session.abandonRotation();
    await expect(session.submitRotation(status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_NOT_PREPARED'});
  });
});

it('keeps no new phrase that was still being made as the client was locked', async() => {
  const session = newSession();
  const quote = await session.quoteRotationFee(status(OLD_KEY));
  fake.managers.timeManager.getServerTime.mockImplementationOnce(async() => {
    session.vault.lock();
    session.abandonRotation();
    return fake.NOW;
  });
  await expect(session.prepareRotation(status(OLD_KEY), quote)).rejects.toMatchObject({type: 'WALLET_VAULT_LOCKED'});
  await expect(session.submitRotation(status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_NOT_PREPARED'});
});

const NEW_SECRET = 'secret:record-new';

function addPendingRotation() {
  fake.disk.secrets.set(NEW_SECRET, textEncoder.encode(fake.NEW_WORDS.join(' ')));
  fake.disk.custody!.pendingRotation = {
    recordId: 'record-new',
    secretRef: NEW_SECRET,
    operationId: 'op-rotation',
    newSigningKey: NEW_KEY,
    validUntil: fake.NOW + 100
  };
}

describe('an update from before a reload', () => {
  beforeEach(addPendingRotation);

  it('is promoted as soon as the server serves its key', async() => {
    const record = await newSession().getMatchingRecord(status(NEW_KEY));
    expect(record).toMatchObject({recordId: 'record-new', secretRef: NEW_SECRET, signingKey: NEW_KEY, rotatedSinceBackup: true});
    expect(record!.awaitingServerKey).toBeUndefined();
    expect(fake.disk.custody!.pendingRotation).toBeUndefined();
    expect([...fake.disk.secrets.keys()]).toEqual([NEW_SECRET]);
  });

  it('is promoted when the journal says the chain confirmed it', async() => {
    fake.engine.resolvePending.mockResolvedValue({operationId: 'op-rotation', phase: 'confirmed'});
    const session = newSession();
    expect((await session.getMatchingRecord(status(OLD_KEY)))?.secretRef).toBe(OLD_SECRET);
    await (session as any).rotationResume;
    expect(fake.disk.custody).toMatchObject({secretRef: NEW_SECRET, signingKey: NEW_KEY, awaitingServerKey: OLD_KEY});
    expect(fake.disk.secrets.has(OLD_SECRET)).toBe(false);
  });

  it('is dropped when the journal never had it once its window closed: it was never broadcast', async() => {
    fake.engine.resolvePending.mockResolvedValue({phase: 'idle'});
    fake.managers.timeManager.getServerTime.mockResolvedValue(fake.NOW + 100 + 60);
    const session = newSession();
    await session.getMatchingRecord(status(OLD_KEY));
    await (session as any).rotationResume;
    expect(fake.disk.custody).toMatchObject({recordId: 'record-old', secretRef: OLD_SECRET, signingKey: OLD_KEY});
    expect(fake.disk.custody!.pendingRotation).toBeUndefined();
    expect([...fake.disk.secrets.keys()]).toEqual([OLD_SECRET]);
  });

  it('holds transfers and backup changes back while it is unsettled', async() => {
    fake.engine.resolvePending.mockReturnValue(new Promise(() => {}));
    const session = newSession();
    await expect(session.send(status(OLD_KEY), {destination: fake.ADDRESS, bounce: false, nanograms: '1'})).rejects.toMatchObject({type: 'WALLET_SEND_IN_PROGRESS'});
    await expect(session.disableBackup(status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_PENDING'});
    expect(await session.isRotationOffered(status(OLD_KEY))).toBe(false);
    expect(fake.disk.custody!.pendingRotation).toBeDefined();
  });
});

describe('an update another tab is sending', () => {
  it('is not dropped by a tab that looks before the journal names it', async() => {
    const tabA = newSession();
    const tabB = newSession();
    await prepare(tabA);

    let journaled!: string, seenByB!: WalletCustodyRecord, newPhraseKept!: boolean;
    fake.engine.sendBoc.mockImplementation(async(request: any) => {
      await tabB.getMatchingRecord(status(OLD_KEY));
      await (tabB as any).rotationResume;
      seenByB = structuredClone(fake.disk.custody!);
      newPhraseKept = !!seenByB.pendingRotation && fake.disk.secrets.has(seenByB.pendingRotation.secretRef);
      journaled = request.operationId;
      return {operationId: request.operationId, phase: 'submitted'};
    });
    fake.engine.resolvePending.mockImplementation(async() => journaled ? {operationId: journaled, phase: 'confirmed'} : {phase: 'idle'});

    await tabA.submitRotation(status(OLD_KEY));
    expect(seenByB.pendingRotation?.operationId).toBe(journaled);
    expect(newPhraseKept).toBe(true);
    expect(fake.disk.custody).toMatchObject({signingKey: NEW_KEY, secretRef: seenByB.pendingRotation!.secretRef});
  });

  it('is left alone by the other tabs while one holds it', async() => {
    installWebLocks();
    try {
      const tabA = newSession();
      const tabB = newSession();
      await prepare(tabA);
      let resolvesByB = -1;
      fake.engine.sendBoc.mockImplementation(async(request: any) => {
        const before = fake.engine.resolvePending.mock.calls.length;
        await tabB.getMatchingRecord(status(OLD_KEY));
        await (tabB as any).rotationResume;
        resolvesByB = fake.engine.resolvePending.mock.calls.length - before;
        return {operationId: request.operationId, phase: 'submitted'};
      });
      fake.engine.resolvePending.mockImplementation(async() => ({operationId: fake.disk.custody!.pendingRotation?.operationId, phase: 'confirmed'}));

      await tabA.submitRotation(status(OLD_KEY));
      expect(resolvesByB).toBe(0);
      expect(fake.disk.custody!.signingKey).toBe(NEW_KEY);
    } finally {
      removeWebLocks();
    }
  });

  it('refuses a second update while another tab sends one', async() => {
    installWebLocks();
    try {
      const tabA = newSession();
      const tabB = newSession();
      await prepare(tabA);
      await prepare(tabB);
      let refusal: any;
      fake.engine.sendBoc.mockImplementation(async(request: any) => {
        refusal = await tabB.submitRotation(status(OLD_KEY)).catch((err) => err);
        return {operationId: request.operationId, phase: 'submitted'};
      });
      fake.engine.resolvePending.mockImplementation(async() => ({operationId: fake.disk.custody!.pendingRotation?.operationId, phase: 'confirmed'}));

      await tabA.submitRotation(status(OLD_KEY));
      expect(refusal).toMatchObject({type: 'ROTATION_ALREADY_SENDING'});
      expect(fake.engine.sendBoc).toHaveBeenCalledTimes(1);
    } finally {
      removeWebLocks();
    }
  });
});

describe('an update from before a reload, while its window is open', () => {
  it('stays pending when the journal names nothing yet', async() => {
    addPendingRotation();
    const session = newSession();
    await session.getMatchingRecord(status(OLD_KEY));
    await (session as any).rotationResume;
    expect(fake.disk.custody!.pendingRotation?.operationId).toBe('op-rotation');
    expect(fake.disk.secrets.has(NEW_SECRET)).toBe(true);
  });
});

describe('the custody records', () => {
  const OTHER_ADDRESS = 'UQ-another-wallet';

  it('keep a key restored while an old one is being dropped', async() => {
    fake.disk.custody!.address = OTHER_ADDRESS;
    const old = structuredClone(fake.disk.custody!);
    const session = newSession();
    let restoring!: Promise<WalletCustodyRecord>;
    fake.disk.afterCustodyRead = async() => {
      restoring = session.restoreFromWords(fake.NEW_WORDS, status(NEW_KEY));
      for(let i = 0; i < 20; ++i) await pause(0);
    };

    await session.dropParked(old);
    const restored = await restoring;
    expect(fake.disk.custody?.recordId).toBe(restored.recordId);
    expect(fake.disk.secrets.has(restored.secretRef)).toBe(true);
    expect(fake.disk.secrets.has(old.secretRef)).toBe(false);
    expect(fake.disk.parked.size).toBe(0);
  });

  it('never take a wallet whose address could not be read for an old one', async() => {
    fake.disk.custody!.address = 'bad:' + fake.ADDRESS;
    fake.managers.appWalletManager.getAddressFunds.mockResolvedValue({nanos: '0', neverUsed: true});
    const state = await newSession().getParkedState(status(OLD_KEY));
    expect(state.wallets).toEqual([]);
    expect(fake.disk.custody).toBeDefined();
    expect(fake.disk.secrets.has(OLD_SECRET)).toBe(true);
  });

  it('drop an old wallet\'s key with the new phrase of its update', async() => {
    addPendingRotation();
    fake.disk.custody!.address = OTHER_ADDRESS;
    fake.managers.appWalletManager.getAddressFunds.mockResolvedValue({nanos: '0', neverUsed: true});

    const state = await newSession().getParkedState(status(OLD_KEY));
    expect(state.wallets).toEqual([]);
    expect(fake.disk.custody).toBeUndefined();
    expect(fake.disk.secrets.size).toBe(0);
  });

  it('keep the new phrase of a confirmed update when the old one is restored against a stale status', async() => {
    fake.disk.secrets.set(NEW_SECRET, textEncoder.encode(fake.NEW_WORDS.join(' ')));
    Object.assign(fake.disk.custody!, {secretRef: NEW_SECRET, signingKey: NEW_KEY, awaitingServerKey: OLD_KEY, rotatedSinceBackup: true});
    fake.disk.secrets.delete(OLD_SECRET);

    await expect(newSession().restoreFromWords(fake.OLD_WORDS, status(OLD_KEY))).rejects.toMatchObject({type: 'WALLET_PHRASE_OUTDATED'});
    expect(fake.disk.custody).toMatchObject({secretRef: NEW_SECRET, signingKey: NEW_KEY});
    expect([...fake.disk.secrets.keys()]).toEqual([NEW_SECRET]);
  });

  it('keep the current key when an old phrase of the same wallet is imported', async() => {
    fake.disk.secrets.set(NEW_SECRET, textEncoder.encode(fake.NEW_WORDS.join(' ')));
    Object.assign(fake.disk.custody!, {secretRef: NEW_SECRET, signingKey: NEW_KEY});
    fake.disk.secrets.delete(OLD_SECRET);

    await expect(newSession().replaceWithImported(fake.OLD_WORDS, async() => status(NEW_KEY))).rejects.toMatchObject({type: 'WALLET_PHRASE_OUTDATED'});
    expect(fake.disk.custody).toMatchObject({secretRef: NEW_SECRET, signingKey: NEW_KEY});
    expect([...fake.disk.secrets.keys()]).toEqual([NEW_SECRET]);
  });

  it('drop only the key the user was asked about', async() => {
    const session = newSession();
    expect(await session.forgetKey('record-asked-about')).toBe(false);
    expect(fake.disk.custody?.recordId).toBe('record-old');
    expect(fake.disk.secrets.has(OLD_SECRET)).toBe(true);

    expect(await session.forgetKey('record-old')).toBe(true);
    expect(fake.disk.custody).toBeUndefined();
    expect(fake.disk.secrets.has(OLD_SECRET)).toBe(false);
  });

  it('are not replaced, nor the phrase shown, while a key update is on its way', async() => {
    addPendingRotation();
    fake.engine.resolvePending.mockReturnValue(new Promise(() => {}));
    const session = newSession();
    const askPassword = vi.fn();

    await expect(session.restoreFromWords(fake.OLD_WORDS, status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_PENDING'});
    await expect(session.replaceWithImported(fake.OLD_WORDS, askPassword)).rejects.toMatchObject({type: 'ROTATION_PENDING'});
    await expect(session.revealPhrase(status(OLD_KEY))).rejects.toMatchObject({type: 'ROTATION_PENDING'});
    expect(askPassword).not.toHaveBeenCalled();
    expect([...fake.disk.secrets.keys()].sort()).toEqual([NEW_SECRET, OLD_SECRET].sort());
    expect(fake.disk.custody!.pendingRotation!.secretRef).toBe(NEW_SECRET);
  });
});

describe('a transfer whose outcome is unknown', () => {
  const params = {destination: fake.ADDRESS, bounce: false, nanograms: '1000000000'};
  let broadcasted: WalletSubmission;
  const broadcast = (answer?: Parameters<NonNullable<WalletSubmission['onAnswer']>>[0]) => {
    const submission = broadcasted = routedNow().pop()!;
    submission.rpcStarted = true;
    if(answer) submission.onAnswer!(answer);
  };

  it('is a transfer still sending, not an error, when the engine cannot tell', async() => {
    fake.engine.send.mockImplementation(async() => {
      broadcast({outcome: 'uncertain', error: 'INTERNAL'});
      throw new Error('submission outcome is unknown: MTP: INTERNAL');
    });

    const outcome = await newSession().send(status(OLD_KEY), params);
    expect(outcome.result.phase).toBe('submissionUnknown');
    expect(outcome.result.operationId).toBe(fake.engine.send.mock.calls[0][0].operationId);
    expect(outcome.answer).toMatchObject({outcome: 'uncertain'});
  });

  it('is one too when the server got it and the engine failed otherwise', async() => {
    fake.engine.send.mockImplementation(async() => {
      broadcast();
      throw new Error('the request timed out');
    });

    expect((await newSession().send(status(OLD_KEY), params)).result.phase).toBe('submissionUnknown');
  });

  it('is an error when the server refused it, or it never reached the server', async() => {
    fake.engine.send.mockImplementation(async() => {
      broadcast({outcome: 'rejected', error: 'WALLET_TRANSFER_SEND_FAILED'});
      throw new Error('send failed: WALLET_TRANSFER_SEND_FAILED');
    });
    await expect(newSession().send(status(OLD_KEY), params)).rejects.toThrow('send failed');

    fake.engine.send.mockRejectedValue(new Error('insufficient wallet balance'));
    await expect(newSession().send(status(OLD_KEY), params)).rejects.toThrow('insufficient');
  });

  it('names the chat message it made, so a later verdict can fail it', async() => {
    fake.engine.send.mockImplementation(async() => {
      broadcast({outcome: 'uncertain', error: 'INTERNAL'});
      throw new Error('submission outcome is unknown: MTP: INTERNAL');
    });

    const toUser = await newSession().send(status(OLD_KEY), {...params, userId: 5 as UserId});
    const submission = broadcasted;
    expect(submission.draft).toBeTruthy();
    expect(toUser.draftRandomId).toBe(submission.randomId);

    expect((await newSession().send(status(OLD_KEY), params)).draftRandomId).toBeUndefined();
  });

  it('holds a link\'s deadline on the chain, never past a transfer\'s own, and refuses one that has passed', async() => {
    fake.engine.send.mockImplementation(async() => ({operationId: 'op', phase: 'submitted'}));
    const session = newSession();
    await session.send(status(OLD_KEY), {...params, payload: 'te6cc', expiresAt: fake.NOW + 60});
    await session.send(status(OLD_KEY), {...params, expiresAt: fake.NOW + 86400});
    const [near, far] = fake.engine.send.mock.calls.map(([request]) => request.intent);
    expect(near.expiration).toEqual({kind: 'exact', unixTimestamp: fake.NOW + 60});
    expect(near.messages[0].body).toEqual({kind: 'rawPayload', boc: 'te6cc'});
    expect(far.expiration).toEqual({kind: 'exact', unixTimestamp: fake.NOW + 300});

    await expect(session.send(status(OLD_KEY), {...params, expiresAt: fake.NOW})).rejects.toMatchObject({type: 'WALLET_LINK_EXPIRED'});
    expect(fake.engine.send).toHaveBeenCalledTimes(2);
  });

  it('quotes once more a moment after a stale seqno, and never off an unfinished trace', async() => {
    vi.useFakeTimers({toFake: ['setTimeout']});
    try {
      const emulation = (isIncomplete: boolean) => ({emulation: {walletFeesNanograms: '5', isIncomplete}});
      fake.engine.previewSend.mockReset()
      .mockRejectedValueOnce(new Error('emulation message was not accepted: EmulationExternalNotAccepted: 133'))
      .mockResolvedValueOnce(emulation(false))
      .mockRejectedValueOnce(new Error('emulation message was not accepted: exit code 37'))
      .mockResolvedValueOnce(emulation(true));
      const session = newSession();

      const quoted = session.previewSend(status(OLD_KEY), params);
      await vi.advanceTimersByTimeAsync(1000);
      expect((await quoted).emulation.walletFeesNanograms).toBe('5');
      await expect(session.previewSend(status(OLD_KEY), params)).rejects.toThrow('exit code 37');
      await expect(session.previewSend(status(OLD_KEY), params)).rejects.toMatchObject({type: 'WALLET_PREVIEW_INCOMPLETE'});
      expect(fake.engine.previewSend).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives each engine client a host of its own, and closes it with its client', async() => {
    const made = hosts();
    made.length = 0;
    const session = newSession();
    await session.getClient(status(OLD_KEY));
    fake.disk.custody = undefined;
    await session.getClient(status(OLD_KEY));
    for(let i = 0; i < 5; ++i) await pause(0);
    expect(made.map((host) => host.closed)).toEqual([true, false]);
  });

  const intent = (unixTimestamp: number) => ({messages: [], expiration: {kind: 'exact', unixTimestamp}}) as any;
  const submitted = async(request: any) => ({operationId: request.operationId, phase: 'submitted'});

  it('holds a dApp\'s deadline on the chain, never past a transfer\'s own', async() => {
    fake.engine.send.mockImplementation(submitted);
    const session = newSession();
    await session.sendTonConnect(status(OLD_KEY), 'ton-connect:77:5', intent(4_102_444_800));
    await session.sendTonConnect(status(OLD_KEY), 'ton-connect:77:6', intent(fake.NOW + 60));
    expect(fake.engine.send.mock.calls.map(([request]: any[]) => request.intent.expiration)).toEqual([
      {kind: 'exact', unixTimestamp: fake.NOW + 300},
      {kind: 'exact', unixTimestamp: fake.NOW + 60}
    ]);
  });

  it('takes its turn the moment nothing sends, leaving no moment another transfer could take it in', async() => {
    let finishOwn = undefined as (() => void) | undefined;
    fake.engine.send.mockImplementation((request: any) => request.operationId.startsWith('ton-connect') ?
      submitted(request) :
      new Promise((resolve) => finishOwn = () => resolve(submitted(request))));
    let release!: () => void;
    const late = new Promise<void>((resolve) => release = resolve);
    fake.managers.timeManager.getServerTime.mockImplementation(async() => {
      await late;
      return fake.NOW;
    });
    const session = newSession();
    const dApp = session.sendTonConnect(status(OLD_KEY), 'ton-connect:77:7', intent(fake.NOW + 60)).then(() => 'sent', (err) => err.type);
    for(let i = 0; i < 10; ++i) await pause(0);
    const own = session.send(status(OLD_KEY), params).then(() => 'sent', (err) => err.type);
    for(let i = 0; i < 10; ++i) await pause(0);
    release();
    for(let i = 0; i < 10; ++i) await pause(0);
    finishOwn?.();
    expect(await dApp).toBe('sent');
    expect(await own).toBe('WALLET_SEND_IN_PROGRESS');
  });

  it('lets a dApp\'s transfer approved while another one sends wait its turn, as long as the request lasts', async() => {
    let release!: () => void;
    fake.engine.send
    .mockImplementationOnce(() => new Promise((resolve) => release = () => resolve({operationId: 'op-first', phase: 'submitted'})))
    .mockImplementation(async(request: any) => ({operationId: request.operationId, phase: 'submitted'}));
    const session = newSession();
    const first = session.send(status(OLD_KEY), params);
    await vi.waitFor(() => expect(fake.engine.send).toHaveBeenCalledTimes(1));

    const dApp = session.sendTonConnect(status(OLD_KEY), 'ton-connect:77:3', intent(fake.NOW + 60));
    await expect(session.sendTonConnect(status(OLD_KEY), 'ton-connect:77:4', intent(fake.NOW))).rejects.toMatchObject({type: 'WALLET_LINK_EXPIRED'});
    for(let i = 0; i < 10; ++i) await pause(0);
    expect(fake.engine.send).toHaveBeenCalledTimes(1);

    release();
    await first;
    expect((await dApp).result.operationId).toBe('ton-connect:77:3');
    expect(fake.engine.send).toHaveBeenCalledTimes(2);
  });

  it('goes out with its own recipient and answer while another account of the tab sends', async() => {
    const made = hosts();
    made.length = 0;
    const release: (() => void)[] = [];
    fake.engine.send.mockImplementation((request: any) => new Promise((resolve) => {
      release.push(() => resolve({operationId: request.operationId, phase: 'submitted'}));
    }));
    const first = new WalletSession(1 as UserId).send(status(OLD_KEY), {...params, userId: 7001 as UserId});
    await vi.waitFor(() => expect(fake.engine.send).toHaveBeenCalledTimes(1));
    const second = new WalletSession(2 as UserId).send(status(OLD_KEY), {...params, userId: 7002 as UserId});
    await vi.waitFor(() => expect(fake.engine.send).toHaveBeenCalledTimes(2));

    expect(made).toHaveLength(2);
    expect(made.map((host) => host.submission?.()?.userId)).toEqual([7001, 7002]);
    release[1]();
    await second;
    expect(made.map((host) => host.submission?.()?.userId)).toEqual([7001, undefined]);
    release[0]();
    await first;
    expect(made.map((host) => host.submission?.()?.userId)).toEqual([undefined, undefined]);
  });

  it('goes out on the account it was started on, after the tab switched to another', async() => {
    fake.engine.send.mockImplementation(async() => ({operationId: 'op', phase: 'submitted'}));
    const made = hosts();
    made.length = 0;
    const session = newSession();
    const tabManagers = rootScope.managers;
    (rootScope as any).managers = {timeManager: {getServerTime: () => Promise.reject(new Error('another account'))}};
    try {
      await session.send(status(OLD_KEY), {...params, expiresAt: fake.NOW + 60});
      expect(fake.engine.send).toHaveBeenCalledTimes(1);
      expect(made.map((host) => host.managers)).toEqual([tabManagers]);
    } finally {
      (rootScope as any).managers = tabManagers;
    }
  });

  it('settles what an earlier tab left unresolved before it signs', async() => {
    fake.engine.send.mockImplementation(async() => ({operationId: 'op', phase: 'submitted'}));
    await newSession().send(status(OLD_KEY), params);
    expect(fake.engine.resolvePending).toHaveBeenCalledTimes(1);
    expect(fake.engine.resolvePending.mock.invocationCallOrder[0]).toBeLessThan(fake.engine.send.mock.invocationCallOrder[0]);
  });

  it('is settled by the engine\'s journal, which is never asked mid-send', async() => {
    fake.engine.resolvePending.mockResolvedValue({operationId: 'op-transfer', phase: 'confirmed'});
    const session = newSession();
    expect(await session.resolvePendingSend(status(OLD_KEY))).toEqual({operationId: 'op-transfer', phase: 'confirmed'});

    let midSend: any = 'not asked';
    fake.engine.send.mockImplementation(async() => {
      midSend = await session.resolvePendingSend(status(OLD_KEY));
      return {operationId: 'op', phase: 'submitted'};
    });
    await session.send(status(OLD_KEY), params);
    expect(midSend).toBeUndefined();
  });
});

describe('proving the wallet is this device\'s', () => {
  it('signs Telegram\'s own challenge only, and only while it lives', async() => {
    const challenge = fake.managers.appWalletManager.getProofChallenge;
    for(const refused of [
      {domain: 'example.com', expires: 2e9},
      {domain: 'telegram.org', expires: fake.NOW}
    ]) {
      challenge.mockResolvedValueOnce({_: 'wallet.proofChallenge', payload: 'challenge', ...refused});
      await expect(newSession().disableBackup(status(OLD_KEY))).rejects.toMatchObject({type: 'WALLET_PROOF_INVALID'});
    }

    expect(fake.managers.appWalletManager.disableBackup).not.toHaveBeenCalled();
    await newSession().disableBackup(status(OLD_KEY));
    expect(fake.managers.appWalletManager.disableBackup).toHaveBeenCalledTimes(1);
  });
});

describe('a client made ahead of a press (prepareClient)', () => {
  const made = () => vi.spyOn(fake.module.WalletClient, 'createStatusless');

  it('is the record\'s, made once, and the client asked for after is that one', async() => {
    const create = made();
    const session = newSession();
    const client = await session.prepareClient(status(OLD_KEY), () => true);
    expect(client).toBeDefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect(await session.getClient(status(OLD_KEY))).toBe(client);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('is not made once what wanted it is gone (its account left) by the time the engine is there', async() => {
    const create = made();
    let wanted = true;
    const session = newSession();
    const engine = session.getEngine;
    session.getEngine = function(this: WalletSession) {
      wanted = false;
      return engine.call(this);
    };

    expect(await session.prepareClient(status(OLD_KEY), () => wanted)).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
  });

  it('is not made when its account is left while the platform host is got ready', async() => {
    const create = made();
    let wanted = true;
    const session = newSession();
    const getPlatformHost = (session as any).getPlatformHost;
    (session as any).getPlatformHost = function(this: WalletSession) {
      wanted = false;
      return getPlatformHost.call(this);
    };

    expect(await session.prepareClient(status(OLD_KEY), () => wanted)).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
    expect((session as any).client).toBeUndefined();
  });

  it('is closed, not kept, when its account is left while it is made', async() => {
    const create = made();
    const close = vi.fn(async() => {});
    create.mockImplementationOnce(async(config: any) => ({config, close}) as any);
    const wanted = () => !create.mock.calls.length;
    const session = newSession();

    expect(await session.prepareClient(status(OLD_KEY), wanted)).toBeUndefined();
    expect(create).toHaveBeenCalledTimes(1);
    expect((session as any).client).toBeUndefined();
    await pause(0);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('settles nothing: a key update on its way leaves it to the press, as it was', async() => {
    addPendingRotation();
    const create = made();
    const before = structuredClone(fake.disk.custody);
    expect(await newSession().prepareClient(status(OLD_KEY), () => true)).toBeUndefined();
    await pause(0);
    expect(create).not.toHaveBeenCalled();
    expect(fake.engine.resolvePending).not.toHaveBeenCalled();
    expect(fake.disk.custody).toEqual(before);
  });

  it('never takes the place of another client in use', async() => {
    const session = newSession();
    const create = made();
    const other = await session.getClient(status(NEW_KEY));
    create.mockClear();
    expect(await session.prepareClient(status(OLD_KEY), () => true)).toBeUndefined();
    expect(create).not.toHaveBeenCalled();
    expect(await session.getClient(status(NEW_KEY))).toBe(other);
  });
});

describe('old wallets on this device', () => {
  const SERVED = fake.ADDRESS;
  const parkedStatus: WalletStatus = {
    presence: 'ready',
    state: {_: 'walletState', pFlags: {}, address: SERVED, public_key: new Uint8Array(32), balance: '0'},
    date: 0
  };

  let session: WalletSession;
  let userId = 100;

  function record(id: string, address: string, words = id): WalletCustodyRecord {
    fake.disk.secrets.set('secret:' + id, textEncoder.encode(words));
    return {
      recordId: id,
      address,
      anchorKey: '11'.repeat(32),
      signingKey: '11'.repeat(32),
      secretRef: 'secret:' + id,
      network: 'mainnet',
      date: 0
    };
  }

  function park(value: WalletCustodyRecord) {
    fake.disk.parked.set(value.recordId, value);
    return value;
  }

  beforeEach(() => {
    fake.disk.secrets.clear();
    fake.disk.parked.clear();
    fake.disk.custody = undefined;
    fake.managers.appWalletManager.getAddressFunds.mockReset();
    fake.managers.appWalletManager.getAddressSigningKey.mockReset();
    fake.managers.timeManager.getServerTime.mockResolvedValue(1000);
    session = WalletSession.get(++userId as UserId);
  });

  it('lists the keys of other wallets with what they hold, not an older key of the served one', async() => {
    fake.disk.custody = record('device', 'UQ-device-old');
    park(record('parked', 'UQ-parked-old'));
    park(record('older-key', SERVED));
    const orphan = park(record('orphan', 'UQ-orphan'));
    fake.disk.secrets.delete(orphan.secretRef);
    fake.managers.appWalletManager.getAddressFunds.mockImplementation(async(address: string) => {
      return address === 'UQ-device-old' ? funds('1500000000') : funds('250000000');
    });

    const state = await session.getParkedState(parkedStatus);
    expect(state.wallets.map((wallet) => [wallet.record.recordId, wallet.nanos])).toEqual([
      ['device', '1500000000'],
      ['parked', '250000000']
    ]);
    expect(state.nanos).toBe('1750000000');
  });

  it('keeps a wallet the chain did not answer for, and then knows no total', async() => {
    park(record('a', 'UQ-a'));
    park(record('b', 'UQ-b'));
    fake.managers.appWalletManager.getAddressFunds.mockImplementation(async(address: string) => {
      if(address === 'UQ-a') throw {type: 'WALLET_TONCENTER_ERROR'};
      return funds('5');
    });

    const state = await session.getParkedState(parkedStatus);
    expect(state.wallets.map((wallet) => wallet.nanos)).toEqual([undefined, '5']);
    expect(state.nanos).toBeUndefined();
  });

  it('drops the key of an empty wallet that was never used, quietly', async() => {
    const empty = park(record('empty', 'UQ-empty'));
    park(record('spent', 'UQ-spent'));
    fake.managers.appWalletManager.getAddressFunds.mockImplementation(async(address: string) => {
      return address === 'UQ-empty' ? funds('0', true) : funds('0');
    });

    const state = await session.getParkedState(parkedStatus);
    expect(state.wallets.map((wallet) => wallet.record.recordId)).toEqual(['spent']);
    await vi.waitFor(() => expect(fake.disk.parked.has(empty.recordId)).toBe(false));
    expect(fake.disk.secrets.has(empty.secretRef)).toBe(false);
  });

  it('asks the chain once a window, again only when told to refresh', async() => {
    park(record('a', 'UQ-a'));
    fake.managers.appWalletManager.getAddressFunds.mockResolvedValue(funds('7'));
    await session.getParkedState(parkedStatus, true);
    await session.getParkedState(parkedStatus);
    expect(fake.managers.appWalletManager.getAddressFunds).toHaveBeenCalledTimes(1);
    await session.getParkedState(parkedStatus, true);
    expect(fake.managers.appWalletManager.getAddressFunds).toHaveBeenCalledTimes(2);
  });

  it('reveals an old wallet\'s phrase from its own key', async() => {
    const old = park(record('a', 'UQ-a', 'one two three'));
    expect(await session.revealParked(old)).toEqual(['one', 'two', 'three']);
  });

  it('switching drops the key and the record, wherever the record is kept', async() => {
    const parked = park(record('parked', 'UQ-parked'));
    const device = fake.disk.custody = record('device', 'UQ-device');
    fake.managers.appWalletManager.getAddressFunds.mockResolvedValue(funds('1'));

    await session.dropParked(parked);
    expect(fake.disk.parked.size).toBe(0);
    expect(fake.disk.secrets.has(parked.secretRef)).toBe(false);
    expect(fake.disk.custody).toBeDefined();

    await session.dropParked(device);
    expect(fake.disk.custody).toBeUndefined();
    expect(fake.disk.secrets.has(device.secretRef)).toBe(false);
    expect((await session.getParkedState(parkedStatus)).wallets).toEqual([]);
  });

  describe('with a key update on its way', () => {
    const PARKED_OLD_KEY = '11'.repeat(32);
    const PARKED_NEW_KEY = '22'.repeat(32);

    function rotating() {
      const value = record('rotating', 'UQ-rotating', 'old words');
      fake.disk.secrets.set('secret:new', textEncoder.encode('new words'));
      value.pendingRotation = {recordId: 'new', secretRef: 'secret:new', operationId: 'op', newSigningKey: PARKED_NEW_KEY, validUntil: 2000};
      return park(value);
    }

    it('shows no phrase and drops none while the chain has not told which one signs', async() => {
      const parked = rotating();
      fake.managers.appWalletManager.getAddressSigningKey.mockRejectedValue(new Error('no answer'));
      await expect(session.revealParked(parked)).rejects.toMatchObject({type: 'ROTATION_PENDING'});
      await expect(session.dropParked(parked)).rejects.toMatchObject({type: 'ROTATION_PENDING'});

      fake.managers.appWalletManager.getAddressSigningKey.mockResolvedValue(PARKED_OLD_KEY);
      await expect(session.revealParked(parked)).rejects.toMatchObject({type: 'ROTATION_PENDING'});
      expect(fake.disk.secrets.has('secret:rotating')).toBe(true);
      expect(fake.disk.secrets.has('secret:new')).toBe(true);
      expect(fake.disk.parked.get('rotating')!.pendingRotation).toBeDefined();
    });

    it('keeps the update\'s phrase once the chain holds its key', async() => {
      const parked = rotating();
      fake.managers.appWalletManager.getAddressSigningKey.mockResolvedValue(PARKED_NEW_KEY);
      expect(await session.revealParked(parked)).toEqual(['new', 'words']);
      expect(fake.disk.parked.has('rotating')).toBe(false);
      expect(fake.disk.parked.get('new')).toMatchObject({secretRef: 'secret:new', signingKey: PARKED_NEW_KEY});
      expect(fake.disk.secrets.has('secret:rotating')).toBe(false);
    });

    it('keeps the old phrase once the update can no longer land', async() => {
      const parked = rotating();
      fake.managers.appWalletManager.getAddressSigningKey.mockResolvedValue(PARKED_OLD_KEY);
      fake.managers.timeManager.getServerTime.mockResolvedValue(5000);
      expect(await session.revealParked(parked)).toEqual(['old', 'words']);
      expect(fake.disk.parked.get('rotating')!.pendingRotation).toBeUndefined();
      expect(fake.disk.secrets.has('secret:new')).toBe(false);

      await session.dropParked(fake.disk.parked.get('rotating')!);
      expect(fake.disk.parked.size).toBe(0);
      expect(fake.disk.secrets.has('secret:rotating')).toBe(false);
    });

    it('drops both phrases of an empty wallet that was never used: no update of it can land', async() => {
      rotating();
      fake.managers.appWalletManager.getAddressFunds.mockResolvedValue(funds('0', true));
      expect((await session.getParkedState(parkedStatus)).wallets).toEqual([]);
      await vi.waitFor(() => expect(fake.disk.parked.size).toBe(0));
      expect(fake.disk.secrets.has('secret:rotating')).toBe(false);
      expect(fake.disk.secrets.has('secret:new')).toBe(false);
      expect(fake.managers.appWalletManager.getAddressSigningKey).not.toHaveBeenCalled();
    });
  });

  it('turns and compares the forms plain arithmetic reads, and asks the engine only for others', async() => {
    fake.module.convertTonAddress.mockClear();
    expect(await session.friendlyAddress(TON_EXAMPLE_RAW)).toBe(TON_EXAMPLE_NON_BOUNCEABLE);
    expect(await session.friendlyAddress(TON_EXAMPLE_NON_BOUNCEABLE, true)).toBe(TON_EXAMPLE_BOUNCEABLE);
    expect(await session.isSameAddress(TON_EXAMPLE_RAW, TON_EXAMPLE_BOUNCEABLE)).toBe(true);
    expect(await session.isOtherAddress(TON_EXAMPLE_NON_BOUNCEABLE, TON_OTHER_ADDRESS)).toBe(true);
    expect(fake.module.convertTonAddress).not.toHaveBeenCalled();

    expect(await session.friendlyAddress('UQ-made-up')).toBe('UQ-made-up');
    expect(fake.module.convertTonAddress).toHaveBeenCalledTimes(1);
  });
});

describe('buying Grams', () => {
  function onramp(providers: any[] | Error) {
    const invoke = vi.fn(async(method: string, params: any) => {
      if(method === 'payments.getOnrampProviders') {
        if(providers instanceof Error) throw providers;
        return providers;
      }

      return {_: 'onrampSession', url: 'https://t.me/wallet/start?startapp=' + params.address};
    });

    return {invoke, manager: {apiManager: {invokeApi: invoke, invokeApiSingle: invoke}} as any};
  }

  const provider = (id: string) => ({_: 'onrampProviderInfo', pFlags: {}, id, name: 'P', crypto_currencies: ['GRAM']});

  it('offers buying only when the server lists Telegram\'s own provider', async() => {
    for(const [providers, available] of [[[provider('p1'), provider('wallet')], true], [[provider('p1')], false], [[], false], [new Error('FAIL'), false]] as const) {
      const {invoke, manager} = onramp(providers as any);
      expect(await AppWalletManager.prototype.isOnrampAvailable.call(manager)).toBe(available);
      expect(invoke.mock.calls[0]).toEqual(['payments.getOnrampProviders', {crypto_currency: 'gram'}]);
    }
  });

  it('opens Telegram\'s provider for the address, in its own currency', async() => {
    const {invoke, manager} = onramp([]);
    const session = await AppWalletManager.prototype.createOnrampSession.call(manager, 'UQ-me');
    expect(invoke.mock.calls).toEqual([['payments.createOnrampSession', {provider: 'wallet', crypto_currency: 'gram', address: 'UQ-me'}]]);
    expect(session.url).toBe('https://t.me/wallet/start?startapp=UQ-me');
  });
});

// Use Desktop's gram_boc_tests fixtures and real engine 0.0.7 messages so the signature offsets come from independently produced BOCs.
const EXTERNAL = 'te6ccgEBAwEA2wABRYgAZ4xQk4U3opHAuJR05zBkP9ox03AUWUCLZzGptmq5eCIMAQHgb3k9gvcbRTBHo0i1Tf6H7+uEc/sWCnBvso+EvWulcg3Sln/+t8K1TbV3ZY0GMfu9SzGLZbD2mX2i7watvgPTB/u6mch//3/9cQAAAAECAwTCrGFc4SyQlfUmZksQauBUlmtXR6JkHwvHYR18E+fdLQIAgMaXjUHo2b8/kzmLv2VlyZq9CkIyoIsmPjPooy9ulySPlJzma5y5fVXX2hgk+42rJJWOyIv9orOu0TaS7uFk8Ac=';
const EXTERNAL_SIGNATURE_AT = 51;
const STATE_INIT = 'te6ccgECBQEAASMAA0eIAGeMUJOFN6KRwLiUdOcwZD/aMdNwFFlAi2cxqbZquXgiEbABAgMAMP8AIJgh10mDCLnyQN+Ahfgz0O0eIO1T2QBSAAAAAAB//3/9sVgYwu51mjANtmKYj5sLSE5BNQcQddZ7R4cEAwsqFRQB4IJOhqLIPT6ZAVSqau5TiNrwViO18a5BfcbDaD7kwgRBs9qp20QMmdor2Eq49U+WG51zil92UuLZeqEeur18hwj7upnIf/9//XEAAAAAAAAADZsMkWTuztpaoK5jxR0a4idQWpWkORvJ/mlZTNwu4yoEAIBibQcxgA3vUtUu9Z0gckIggtUepLQeyuRyq8CwTKsH+YviQW5yhCnSUky2x7ssTWQ8FztE7UtBqc6G6SSvQJMH';
const STATE_INIT_SIGNATURE_AT = 124;
const INTERNAL = 'te6ccgEBAwEA6AABYEIAGeMUJOFN6KRwLiUdOcwZD/aMdNwFFlAi2cxqbZquXgiAAAAAAAAAAAAAAAAAAQEB4GjrM3YMvhbU9Hg0G1vQpJVrg5iC886zd6ZNwSAmZRCh2fClR/+rNimR/GY/gmH80A5VJ+8DDRO9q+CrtyIitA77upnHf/9//XEAAAABAgMEk6mZyJrraLyLwzObhObSS7c/VCofehNrPY77xbJQoDUCAIBWCljSrxoHWqV8hxqGgA1c/Ns5vGKNvWAKMFPRbs91WEA37cX7cP9JJc8cEsjbVg5Ue4we4AJjn4VCaU01HWQE';
const INTERNAL_SIGNATURE_AT = 64;
const ENGINE_EXTERNAL_UNDEPLOYED = 'te6ccgECBgEAAUYAA0eIAMMp/ynw+mHLiUODkjQjNN/tYYBxYr/mYj8g35GYMxdMEbABAgMAMP8AIJgh10mDCLnyQN+Ahfgz0O0eIO1T2QBSAAAAAAB//38ROkdcC+7ziB8fVfHz5Z6pMCT1qGCk8RhyPDwQ1hFfz6EC4ARSvbk9iPYke0aQ58rfVakfS+8oh+efEk19bA0OCKWezSRLcjksBk7qXS0nKCr0r9XGRS/0cA4yuPbEd/hidAX7upnIf/9/EWrTYHkAAAAA/jKWVJ6UZHyfievKkPqzDf+2yAwJxzwfFIGiW4bn8WMEBQCAPfhKpJKXP0EfwXKRWSFVsHtT/u8rLaUAY1g1QOkd6uQm93k3Uo3ysbatCMi3GMcGcrcFYdRsypJB1N0FDyBoCgBAZAgFFl20+sikIksyivQeQc1io+4OvgiLygx26MyWX3I=';
const ENGINE_EXTERNAL_UNDEPLOYED_SIGNATURE_AT = 124;
const ENGINE_INTERNAL_UNDEPLOYED = 'te6ccgECBgEAAVMAA2FCADDKf8p8Pphy4lDg5I0IzTf7WGAcWK/5mI/IN+RmDMXTAAAAAAAAAAAAAAAAAAI2AQIDADD/ACCYIddJgwi58kDfgIX4M9DtHiDtU9kAUgAAAAAAf/9/ETpHXAvu84gfH1Xx8+WeqTAk9ahgpPEYcjw8ENYRX8+hAuBYnudR73M+cT+8pEqO5WVrNk0XXhDp3VJx39VgWHZjqaBIIJfQ/Dri9Tk8zVqru8uz9g8NW/caPEorQyx5he0I+7qZx3//fxFq02B5AAAAAM5X/WvjffBZ+0EyOvVWy7oEUPDKm9YRifJTUBBENmcABAUAgG6gL4RSyDnaKEnKp/xnF56AE3klSKprmXH39D0L4FUIkCXRc5xklQBCdDZrTLGKDA+xLa/fAit34NwRBBLxrw0AQPVwnLw2aFoaziBMicyyhpvmrHJFzS61+niu6/Bz1wEg';
const ENGINE_INTERNAL_UNDEPLOYED_SIGNATURE_AT = 137;
const ENGINE_EXTERNAL = 'te6ccgEBBAEA/gABRYgA9x/mpmYca9JHlq5SW8juVt/rIiJHcKm1Mu2pNQmO8fwMAQLg7mYuf9OdCVO7zsg2e7mRcdfqgXgfnqT8hgJ+1LtlrRVPvAqx06FRphHgZbpFyO61uJ3i+yKQZx6tnG6jIbQeBPu6mch//38RatNhZwAAAAd/L1jSu6Im7ZoLplVC3qudr9M3PBZh3UXZ8EJgkIaHhAIDAIB0WeEOtS3S3UFZqqRl8MGck4CcddLBvqg+uiMlyPJ8VAWFsn1SVxYmZh+NuukR7xVAbVvNbSbJEc+1Xa8jk4kCAEClf9uLs6TMPVLMgbKJvJA6dzP5sLVHiniQmi4Jpm9Zeg==';
const ENGINE_EXTERNAL_SIGNATURE_AT = 51;
const ENGINE_INTERNAL = 'te6ccgECBAEAAQsAAWBCAD3H+amZhxr0keWrlJbyO5W3+siIkdwqbUy7ak1CY7x/AAAAAAAAAAAAAAAAAAEBAuDfIcKm5pewHFitK9zCZKnullvywtBDeBcDN+RVNELBcyXjCOoaN+LgtgZHJDqHIGtOkPxPHAvvpx4LVCDGO/cA+7qZx3//fxFq02FnAAAABzITUMsZ+B7zVWqhZowiSfbTnrVMYUguVeRGcvZ992HZAgMAgCWqAD6UTT3vVyWJ6ioFZxhbzBSDxFYnPJtxwPgvkO3lo7zBl0Vm60YqudTAxUCAi6Cr7G4U4FGzr5npwv973AQAQKvoZGnMX27zLomFQosXzbMWWA2KjEnw9r1PzDjvdFgo';
const ENGINE_INTERNAL_SIGNATURE_AT = 65;
const SIGNATURE_BYTES = 64;
const COMMENT = 'te6cckEBAQEADAAAFAAAAABIZWxsbyGVgYQo';
const ROTATION_ACCOUNT = '0:' + '1'.repeat(64);

function expectDisarmed(original: string, signatureAt: number) {
  const disarmed = breakRotationSignature(original);
  expect(disarmed).toBeTruthy();
  const was = base64ToBytes(original);
  const now = base64ToBytes(disarmed!);
  expect(now.length).toBe(was.length);
  let changed = 0;
  for(let i = 0; i < was.length; ++i) {
    if(was[i] === now[i]) continue;
    expect(i >= signatureAt && i < signatureAt + SIGNATURE_BYTES, `byte ${i} changed outside the signature`).toBe(true);
    ++changed;
  }

  expect(changed).toBeGreaterThanOrEqual(SIGNATURE_BYTES / 2);
}

function withChecksum(boc: string) {
  const bytes = base64ToBytes(boc);
  bytes[4] |= 0x40;
  const crc = crc32c(bytes);
  return bytesToBase64([...bytes, crc & 0xff, (crc >>> 8) & 0xff, (crc >>> 16) & 0xff, (crc >>> 24) & 0xff]);
}

describe('crc32 helpers', () => {
  it('computes both polynomials on the standard check input', () => {
    const input = new TextEncoder().encode('123456789');
    expect(crc32(input)).toBe(0xcbf43926);
    expect(crc32c(input)).toBe(0xe3069283);
  });
});

describe('disarming the fee quote', () => {
  it('replaces only the request signature of an external rotation', () => {
    expectDisarmed(EXTERNAL, EXTERNAL_SIGNATURE_AT);
  });

  it('replaces only the request signature of a rotation that carries a state init', () => {
    expectDisarmed(STATE_INIT, STATE_INIT_SIGNATURE_AT);
  });

  it('replaces only the request signature of an internal rotation', () => {
    expectDisarmed(INTERNAL, INTERNAL_SIGNATURE_AT);
  });

  it('disarms the rotations engine 0.0.7 signs, with the old key encrypted beside the proof', () => {
    expectDisarmed(ENGINE_EXTERNAL, ENGINE_EXTERNAL_SIGNATURE_AT);
    expectDisarmed(ENGINE_INTERNAL, ENGINE_INTERNAL_SIGNATURE_AT);
    expectDisarmed(ENGINE_EXTERNAL_UNDEPLOYED, ENGINE_EXTERNAL_UNDEPLOYED_SIGNATURE_AT);
    expectDisarmed(ENGINE_INTERNAL_UNDEPLOYED, ENGINE_INTERNAL_UNDEPLOYED_SIGNATURE_AT);
  });

  it('gives every quote its own random signature', () => {
    const first = breakRotationSignature(EXTERNAL);
    const second = breakRotationSignature(EXTERNAL);
    expect(first).toBeTruthy();
    expect(first).not.toBe(second);
  });

  it('keeps the checksum of a checksummed message valid', () => {
    const disarmed = base64ToBytes(breakRotationSignature(withChecksum(EXTERNAL))!);
    const till = disarmed.length - 4;
    const found = (disarmed[till] | (disarmed[till + 1] << 8) | (disarmed[till + 2] << 16) | (disarmed[till + 3] << 24)) >>> 0;
    expect(found).toBe(crc32c(disarmed.subarray(0, till)));
  });

  it('refuses anything but one signed rotation request', () => {
    const foreign = base64ToBytes(EXTERNAL);
    foreign[EXTERNAL_SIGNATURE_AT + SIGNATURE_BYTES] = 0;
    const cases: [string, string][] = [
      ['an empty message', ''],
      ['text that is not base64', 'not base64 at all'],
      ['a truncated message', bytesToBase64(base64ToBytes(EXTERNAL).subarray(0, 80))],
      ['a message with a trailing byte', bytesToBase64([...base64ToBytes(EXTERNAL), 0x20])],
      ['a message that is not a rotation', bytesToBase64(foreign)],
      ['a comment', COMMENT]
    ];

    for(const [name, boc] of cases) {
      expect(breakRotationSignature(boc), name).toBeUndefined();
    }
  });
});

describe('pricing the update', () => {
  it('asks the emulator exactly what the engine asks, with signature checks off', () => {
    const request = emulateTraceRequest('AAAA');
    expect(request.post).toBe(true);
    expect(request.endpoint).toBe(EMULATE_TRACE_ENDPOINT);
    expect(request.endpoint).toBe('/api/emulate/v1/emulateTrace');
    expect(JSON.parse(request.payload!)).toEqual({
      boc: 'AAAA',
      ignore_chksig: true,
      include_code_data: false,
      include_address_book: false,
      include_metadata: false,
      with_actions: true,
      mc_block_seqno: null
    });
  });

  const emulatedTrace = (root: Record<string, any>, hash = 'root') => JSON.stringify({
    mc_block_seqno: 17,
    trace: {tx_hash: hash},
    transactions: {root},
    is_incomplete: false
  });

  const transaction = (patch: {fees?: any, aborted?: any, compute?: any, action?: any, account?: any} = {}) => ({
    account: 'account' in patch ? patch.account : ROTATION_ACCOUNT,
    total_fees: 'fees' in patch ? patch.fees : '11',
    description: {
      type: 'ord',
      aborted: 'aborted' in patch ? patch.aborted : false,
      compute_ph: {success: true, exit_code: 0, ...patch.compute},
      action: {success: true, result_code: 0, ...patch.action}
    }
  });

  it('reads the root transaction\'s own fee', () => {
    expect(parseEmulatedTrace(emulatedTrace(transaction()))).toEqual({fee: '11', account: ROTATION_ACCOUNT});
    expect(parseEmulatedTrace(emulatedTrace(transaction({fees: '0'})))).toEqual({fee: '0', account: ROTATION_ACCOUNT});
    expect(parseEmulatedTrace(emulatedTrace(transaction({fees: '0004200000'})))?.fee).toBe('4200000');
  });

  it('takes exit code 1 for the success it is', () => {
    expect(parseEmulatedTrace(emulatedTrace(transaction({compute: {exit_code: 1}})))?.fee).toBe('11');
  });

  it('refuses a failed, aborted or malformed emulation', () => {
    const cases: [string, string][] = [
      ['compute exit code 33', emulatedTrace(transaction({compute: {exit_code: 33}}))],
      ['compute exit code 2', emulatedTrace(transaction({compute: {exit_code: 2}}))],
      ['action result code 34', emulatedTrace(transaction({action: {result_code: 34}}))],
      ['compute not successful', emulatedTrace(transaction({compute: {success: false}}))],
      ['action not successful', emulatedTrace(transaction({action: {success: false}}))],
      ['aborted', emulatedTrace(transaction({aborted: true}))],
      ['no aborted flag', emulatedTrace(transaction({aborted: undefined}))],
      ['a negative fee', emulatedTrace(transaction({fees: '-1'}))],
      ['a numeric fee', emulatedTrace(transaction({fees: 11}))],
      ['no account', emulatedTrace(transaction({account: ''}))],
      ['a root that is not listed', emulatedTrace(transaction(), 'other')],
      ['not JSON', '{'],
      ['an error body', JSON.stringify({error: 'failed'})]
    ];

    for(const [name, json] of cases) {
      expect(parseEmulatedTrace(json), name).toBeUndefined();
    }
  });

  it('offers the update when the balance covers the fee, a top-up otherwise', () => {
    expect(makeRotationQuote('4200000', '1720580000000')).toEqual({fee: '4200000', insufficient: false});
    expect(makeRotationQuote('4200000', '4200000')).toEqual({fee: '4200000', insufficient: false});
    expect(makeRotationQuote('4200000', '4199999')).toEqual({fee: '4200000', insufficient: true});
    expect(makeRotationQuote('4200000', 0)).toEqual({fee: '4200000', insufficient: true});
    expect(isRotationFeeCovered('1', undefined as unknown as string)).toBe(false);
    expect(isRotationFeeCovered('99999999999999999999', '100000000000000000000')).toBe(true);
  });
});

describe('settling a sent update', () => {
  const OPERATION = 'op-1';

  it('follows the journal for the update\'s own operation', () => {
    expect(rotationSnapshotVerdict(OPERATION, {operationId: OPERATION, phase: 'confirmed'}, false)).toBe('confirmed');
    expect(rotationSnapshotVerdict(OPERATION, {operationId: OPERATION, phase: 'replaced'}, false)).toBe('ROTATION_REPLACED');
    expect(rotationSnapshotVerdict(OPERATION, {operationId: OPERATION, phase: 'expired'}, false)).toBe('ROTATION_EXPIRED');
    for(const phase of ['failed', 'cancelled', 'superseded', 'sequenceNumberConsumed'] as const) {
      expect(rotationSnapshotVerdict(OPERATION, {operationId: OPERATION, phase}, true), phase).toBe('ROTATION_FAILED');
    }

    for(const phase of ['idle', 'persisting', 'readyToSubmit', 'submitting', 'submissionUnknown', 'submitted', 'handedOff'] as const) {
      expect(rotationSnapshotVerdict(OPERATION, {operationId: OPERATION, phase}, true), phase).toBe('wait');
    }
  });

  it('drops an update the journal does not name only when the journal is authoritative', () => {
    expect(rotationSnapshotVerdict(OPERATION, {operationId: 'op-0', phase: 'confirmed'}, true)).toBe('ROTATION_FAILED');
    expect(rotationSnapshotVerdict(OPERATION, {phase: 'idle'}, true)).toBe('ROTATION_FAILED');
    expect(rotationSnapshotVerdict(OPERATION, {operationId: 'op-0', phase: 'confirmed'}, false)).toBe('wait');
    expect(rotationSnapshotVerdict(OPERATION, {phase: 'idle'}, false)).toBe('wait');
  });

  it('takes the journal\'s silence for an answer only once no copy of the update can land', () => {
    expect(isRotationJournalAuthoritative(1000, 999, 60)).toBe(false);
    expect(isRotationJournalAuthoritative(1000, 1059, 60)).toBe(false);
    expect(isRotationJournalAuthoritative(1000, 1060, 60)).toBe(true);
  });

  it('names engine failures by what the user is told', () => {
    expect(rotationErrorType(new Error('previous submission outcome is unresolved'))).toBe('ROTATION_ALREADY_SENDING');
    expect(rotationErrorType(new Error('prepared BOC seqno 7 does not match current wallet seqno 8'))).toBe('ROTATION_ALREADY_SENDING');
    expect(rotationErrorType(new Error('insufficient wallet balance including fees: requested 5'))).toBe('ROTATION_FEES');
    expect(rotationErrorType('send failed: refused')).toBe('ROTATION_REFUSED');
    expect(rotationErrorType(new Error('wallet key rotation is unavailable: not deployed'))).toBe('ROTATION_PREPARE_FAILED');
    expect(rotationErrorType({type: 'ROTATION_EXPIRED'})).toBe('ROTATION_EXPIRED');
    expect(rotationErrorType(new Error('something else'))).toBe('ROTATION_FAILED');
    expect(isRotationSubmissionUnknown(new Error('submission outcome is unknown: timeout'))).toBe(true);
    expect(isRotationSubmissionUnknown(new Error('send failed: refused'))).toBe(false);
  });

  const ROT_OLD_KEY = 'aa'.repeat(32);
  const ROT_NEW_KEY = 'bb'.repeat(32);
  const ROT_THIRD_KEY = 'cc'.repeat(32);
  const record: WalletCustodyRecord = {
    recordId: 'record-old',
    address: 'UQA8RRt6mUoTcShtSDlxDvF1SX6Femu9dMCB-ZTK3uQ-aU_k',
    anchorKey: '11'.repeat(32),
    signingKey: ROT_OLD_KEY,
    secretRef: 'secret-old',
    network: 'mainnet',
    date: 1,
    pendingRotation: {
      recordId: 'record-new',
      secretRef: 'secret-new',
      operationId: OPERATION,
      newSigningKey: ROT_NEW_KEY,
      validUntil: 1000
    }
  };

  it('promotes a confirmed update in one record: new phrase, new key, the old key answered for meanwhile', () => {
    const promoted = promoteRotationRecord(record, ROT_OLD_KEY);
    expect(promoted).toMatchObject({
      recordId: 'record-new',
      secretRef: 'secret-new',
      anchorKey: record.anchorKey,
      address: record.address,
      signingKey: ROT_NEW_KEY,
      awaitingServerKey: ROT_OLD_KEY,
      rotatedSinceBackup: true,
      pendingRotation: undefined
    });

    expect(promoteRotationRecord(record, ROT_NEW_KEY).awaitingServerKey).toBeUndefined();
    const settled = {...record, pendingRotation: undefined as WalletCustodyRecord['pendingRotation']};
    expect(promoteRotationRecord(settled, ROT_OLD_KEY)).toBe(settled);
  });

  it('signs for the served key, and for the replaced one only until the server catches up', () => {
    const promoted = promoteRotationRecord(record, ROT_OLD_KEY);
    expect(isRecordSigningFor(record, ROT_OLD_KEY)).toBe(true);
    expect(isRecordSigningFor(record, ROT_NEW_KEY)).toBe(false);
    expect(isRecordSigningFor(promoted, ROT_OLD_KEY)).toBe(true);
    expect(isRecordSigningFor(promoted, ROT_NEW_KEY)).toBe(true);
    expect(isRecordSigningFor(promoted, ROT_THIRD_KEY)).toBe(false);

    expect(settleAwaitingServerKey(promoted, ROT_OLD_KEY)).toBeUndefined();
    const caughtUp = settleAwaitingServerKey(promoted, ROT_NEW_KEY)!;
    expect(caughtUp.awaitingServerKey).toBeUndefined();
    expect(isRecordSigningFor(caughtUp, ROT_NEW_KEY)).toBe(true);
    const movedOn = settleAwaitingServerKey(promoted, ROT_THIRD_KEY)!;
    expect(movedOn.awaitingServerKey).toBeUndefined();
    expect(isRecordSigningFor(movedOn, ROT_OLD_KEY)).toBe(false);
    expect(settleAwaitingServerKey(caughtUp, ROT_NEW_KEY)).toBeUndefined();
  });
});

describe('the backup quiz', () => {
  it('asks one word of the anchor half and two of the signing half of an update\'s new phrase', () => {
    for(let i = 0; i < 200; ++i) {
      const indexes = backupQuizIndexes(24, true);
      expect(indexes).toHaveLength(3);
      expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
      expect(indexes[0]).toBeLessThan(12);
      expect(indexes[1]).toBeGreaterThanOrEqual(12);
      expect(indexes[2]).toBeGreaterThan(indexes[1]);
      expect(indexes[2]).toBeLessThan(24);
    }
  });

  it('never asks the same signing word twice, whatever the draws', () => {
    expect(backupQuizIndexes(24, true, () => 0)).toEqual([0, 12, 13]);
    expect(backupQuizIndexes(24, true, (max) => max - 1)).toEqual([11, 22, 23]);
  });

  it('asks three distinct words of any other phrase, from all of it', () => {
    for(const count of [12, 24]) {
      for(let i = 0; i < 200; ++i) {
        const indexes = backupQuizIndexes(count, false);
        expect(new Set(indexes).size).toBe(3);
        expect(indexes.every((index) => index >= 0 && index < count)).toBe(true);
        expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
      }
    }

    const draws = () => {
      let next = 0;
      return () => next++;
    };
    expect(backupQuizIndexes(24, false, draws())).toEqual([0, 1, 2]);
    expect(backupQuizIndexes(24, true, draws())).toEqual([2, 12, 14]);
  });
});

describe('the write-down', () => {
  it('takes the words as written only once they have been up for 10 seconds', () => {
    const shownAt = 1_000_000;
    expect(BACKUP_WRITE_DOWN_DELAY).toBe(10_000);
    expect(isBackupWriteDownTooQuick(shownAt, shownAt)).toBe(true);
    expect(isBackupWriteDownTooQuick(shownAt, shownAt + 9_999)).toBe(true);
    expect(isBackupWriteDownTooQuick(shownAt, shownAt + 10_000)).toBe(false);
    expect(isBackupWriteDownTooQuick(shownAt, shownAt + 120_000)).toBe(false);
  });
});
