import type {Message} from '@layer';
import {STORE_OWNER_KEY} from '@config/databases/state';
import underLock from '@helpers/underLock';
import createSerializedQueue from '@helpers/createSerializedQueue';
import noop from '@helpers/noop';
import deferredPromise, {type CancellablePromise} from '@helpers/cancellablePromise';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {FullMid, makeFullMid, splitFullMid} from '@appManagers/utils/messages/fullMid';
import MessageDeletions, {
  getMessageScope,
  isInMessageScope,
  type MessageScope,
  type MessageScopeFilter
} from '@appManagers/utils/messages/messageDeletions';
import {OwnedStoreKeys, UnsettledWrites} from '@appManagers/utils/messages/ownedStore';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';

const MAX_UNSETTLED_WRITES = 100;

/** The deletions kept on disk for the other workers of the site: at most this many, none older than a transcription runs. */
const MAX_DELETION_MARKS = 1000;
const MAX_SCOPE_MARKS = 100;
const DELETION_MARK_TTL = 24 * 60 * 60e3;

export type LocalTranscriptionWord = [text: string, start: number, end: number];

export type LocalTranscription = {
  text: string,
  language?: string,
  words?: LocalTranscriptionWord[],
  noSpeech?: boolean,
  /** The document it was made of: an edit may put other audio under the same message id. */
  documentId?: DocId
};

type StoredTranscription = LocalTranscription & {message?: MessageScope, startedAt?: number};

export const TRANSCRIPTIONS_CLEARED_KEY = 'cleared';

export const TRANSCRIPTIONS_DELETED_KEY = 'deleted';
type ScopeMark = [peerId: PeerId, scope: MessageScopeFilter, at: number];
type DeletionMarksOnDisk = {user: PeerId, at: Record<string, number>, scopes?: ScopeMark[]};

export const TRANSCRIPTIONS_CUTOFFS_KEY = 'cutoffs';
type ChannelCutoffsOnDisk = {user: PeerId, at: Record<string, number>};

const isCutOffBy = (peerId: PeerId, maxId: number) => (_peerId: PeerId, mid: number) => _peerId === peerId && getServerMessageId(mid) <= maxId;

// An unknown or edited message may still be shown with audio in another worker, so its deletion may need a tombstone.
const holdsNoTranscription = (message: Message | undefined) => {
  return message?._ === 'messageService' || (
    message?._ === 'message' &&
    !message.edit_date &&
    getMediaFromMessage(message, true)?._ !== 'document'
  );
};

type IndexKey = `index_${number}`;
const getIndexKey = (mid: number): IndexKey => `index_${mid}`;
const isIndexKey = (key: IDBValidKey) => typeof(key) === 'string' && key.startsWith('index_');

export type LocalTranscriptionsRecords = Record<FullMid, StoredTranscription> & Record<IndexKey, FullMid> & {
  [STORE_OWNER_KEY]: PeerId,
  [TRANSCRIPTIONS_CLEARED_KEY]: number,
  [TRANSCRIPTIONS_DELETED_KEY]: DeletionMarksOnDisk,
  [TRANSCRIPTIONS_CUTOFFS_KEY]: ChannelCutoffsOnDisk
};

type StoredKey = keyof LocalTranscriptionsRecords & string;

export interface LocalTranscriptionsStorage {
  get<K extends StoredKey>(key: K, useCache?: boolean, strict?: boolean): Promise<LocalTranscriptionsRecords[K]>;
  set(obj: Partial<LocalTranscriptionsRecords>): Promise<unknown>;
  delete(key: FullMid | IndexKey): Promise<unknown>;
  getAllKeys(strict?: boolean): Promise<IDBValidKey[]>;
  clearAllBut(keys: StoredKey[], keptEncrypted?: StoredKey[], written?: Partial<LocalTranscriptionsRecords>): Promise<unknown>;
  forgetCache(): void;
  // Encrypted set and delete can resolve before disk commit. Passing committed makes a failed commit reject.
  whenSaved(committed?: boolean): Promise<unknown>;
  // An encrypted write replaces the whole store, so forWrite must reject if freshness cannot be checked.
  reloadIfChangedElsewhere(forWrite?: boolean): Promise<boolean>;
}

type DeletionMarks = {deletions: MessageDeletions, deleted: Set<FullMid>};

export type LocalTranscriptionsContext = {
  isChannel: (peerId: PeerId) => boolean,
  getMessage: (peerId: PeerId, mid: number) => Message | undefined,
  getLegacyMessage?: (mid: number) => Message | undefined,
  getUser: () => PeerId,
  settle: (userId: PeerId) => Promise<boolean>,
  /** Taken around `lockName`, never inside it. */
  whileStoreStays?: <T>(task: () => Promise<T>) => Promise<T>,
  isCutOff?: (peerId: PeerId, mid: number) => boolean,
  /** Held till the write is on the disk, exclusive for a write and shared for a lookup: workers of the site take turns, so one's read-modify-write never lands over another's "Clear cache". */
  lockName?: string
};

export default class LocalTranscriptions {
  private keys = new OwnedStoreKeys(
    () => this.storage.getAllKeys(true).then((keys) => keys.filter((key) => !isIndexKey(key))),
    [STORE_OWNER_KEY, TRANSCRIPTIONS_CLEARED_KEY, TRANSCRIPTIONS_DELETED_KEY, TRANSCRIPTIONS_CUTOFFS_KEY],
    true
  );
  private writes = createSerializedQueue();
  private unsettled = new UnsettledWrites(MAX_UNSETTLED_WRITES);
  private marks = new Map<PeerId, DeletionMarks>();
  private seenCleared: number;
  private pendingReads = new Map<PeerId, Map<FullMid, CancellablePromise<StoredTranscription>>>();

  constructor(
    private storage: LocalTranscriptionsStorage,
    private context: LocalTranscriptionsContext
  ) {}

  /** Under the store's lock across workers, held till what it wrote is on the disk (`whenSaved`); taken inside `whileStoreStays`, never around it. */
  private enqueue<T>(task: () => Promise<T>, getMode: () => LockMode = () => 'exclusive') {
    const {lockName, whileStoreStays} = this.context;
    const run = async() => {
      try {
        return await task();
      } finally {
        await this.storage.whenSaved().catch(noop);
      }
    };
    const locked = () => lockName ? underLock(lockName, getMode(), run) : run();

    return this.writes.enqueue(() => whileStoreStays ? whileStoreStays(locked) : locked());
  }

  private getMarks(userId = this.context.getUser()) {
    let marks = this.marks.get(userId);
    if(!marks) this.marks.set(userId, marks = {deletions: new MessageDeletions(this.context.isChannel), deleted: new Set()});
    return marks;
  }

  /** `key` as the disk keeps it. Throws when it cannot be read now: never taken for nothing kept. */
  private readDisk<K extends StoredKey>(key: K) {
    return this.storage.get(key, false, true);
  }

  private getKeys(strict?: boolean) {
    return this.keys.get(this.context.getUser(), strict);
  }

  private write(operation: () => Promise<unknown>, takes?: 'deletion' | 'all') {
    const userId = this.context.getUser();
    // End the current lookup batch at a write so callers arriving afterward cannot join a read queued before it.
    this.pendingReads.clear();
    return this.enqueue(() => this.unsettled.write({
      userId,
      currentUser: this.context.getUser(),
      operation: takes ? async() => {
        await operation();
        await this.storage.whenSaved(true);
      } : operation,
      takes,
      settle: (userId) => this.context.settle(userId),
      drain: (userId) => this.unsettled.run(userId)
    })).catch(() => false);
  }

  private async settle(userId: PeerId) {
    return await this.context.settle(userId) && await this.unsettled.run(userId);
  }

  public async get(peerId: PeerId, mid: number): Promise<LocalTranscription | undefined> {
    const userId = this.context.getUser();
    const stored = await this.read(userId, makeFullMid(peerId, mid)).catch((): StoredTranscription => undefined);
    if(!stored || !this.canKeep(userId, peerId, mid, Infinity, stored.message)) return;
    const {message, startedAt, ...transcription} = stored;
    return transcription;
  }

  private read(userId: PeerId, key: FullMid) {
    let batch = this.pendingReads.get(userId);
    if(!batch) {
      const round: Map<FullMid, CancellablePromise<StoredTranscription>> = batch = new Map();
      this.pendingReads.set(userId, round);
      const close = () => {
        if(this.pendingReads.get(userId) === round) this.pendingReads.delete(userId);
      };

      this.enqueue(async() => {
        close();
        const keys = [...round.keys()];
        if(!await this.settle(userId)) return;
        // from the disk: another worker may have written or deleted it since; where that cannot be told, none is served
        await this.storage.reloadIfChangedElsewhere(true);
        const values = await Promise.all(keys.map((key) => this.readDisk(key)));
        const stale = await this.findTakenOnDisk(userId, keys.filter((_, idx) => values[idx]), values.filter(Boolean));
        keys.forEach((key, idx) => round.get(key).resolve(stale.includes(key) ? undefined : values[idx]));
        if(stale.length) this.purgeTaken(stale);
      }, () => this.unsettled.length ? 'exclusive' : 'shared').then(() => {
        round.forEach((deferred) => deferred.resolve(undefined));
      }, (error) => {
        close();
        round.forEach((deferred) => deferred.reject(error));
      });
    }

    let deferred = batch.get(key);
    if(!deferred) batch.set(key, deferred = deferredPromise());
    return deferred;
  }

  private canKeep(userId: PeerId, peerId: PeerId, mid: number, startedAt: number, scope?: MessageScope) {
    const {deleted, deletions} = this.getMarks(userId);
    return !deleted.has(makeFullMid(peerId, mid)) &&
      !deletions.isMessageCutOff(peerId, mid) &&
      !this.context.isCutOff?.(peerId, mid) &&
      !deletions.isClearedSince(peerId, mid, startedAt, scope);
  }

  private async readClearedMark() {
    await this.storage.reloadIfChangedElsewhere(true);
    const cleared = await this.readDisk(TRANSCRIPTIONS_CLEARED_KEY) ?? 0;
    if(cleared !== (this.seenCleared ?? 0)) {
      this.seenCleared = cleared;
      this.storage.forgetCache();
      this.keys.forget();
    }

    return cleared;
  }

  private async isClearedOnDiskSince(startedAt: number) {
    return startedAt <= await this.readClearedMark();
  }

  private async markDeletedOnDisk(marks: string[], scopes: ScopeMark[] = []) {
    const now = Date.now();
    const user = this.context.getUser();
    const onDisk = await this.readDisk(TRANSCRIPTIONS_DELETED_KEY);
    const isUsers = onDisk && onDisk.user === user;
    const kept = isUsers ? Object.entries(onDisk.at).filter(([, at]) => now - at < DELETION_MARK_TTL) : [];
    marks.forEach((mark) => kept.push([mark, now]));
    kept.sort((a, b) => a[1] - b[1]);
    const keptScopes = (isUsers && onDisk.scopes || []).filter(([, , at]) => now - at < DELETION_MARK_TTL).concat(scopes);
    await this.storage.set({[TRANSCRIPTIONS_DELETED_KEY]: {
      user,
      at: Object.fromEntries(kept.slice(-MAX_DELETION_MARKS)),
      ...(keptScopes.length ? {scopes: keptScopes.slice(-MAX_SCOPE_MARKS)} : {})
    }});
  }

  private async isDeletedOnDisk(userId: PeerId, peerId: PeerId, mid: number, startedAt: number, scope?: MessageScope) {
    return this.isDeletedIn(await this.readDisk(TRANSCRIPTIONS_DELETED_KEY), userId, peerId, mid, startedAt, scope);
  }

  private isDeletedIn(marks: DeletionMarksOnDisk, userId: PeerId, peerId: PeerId, mid: number, startedAt: number, scope?: MessageScope) {
    if(!marks || marks.user !== userId) return false;
    const onDisk = marks.at;
    const serverId = getServerMessageId(mid);
    return onDisk[makeFullMid(peerId, mid)] !== undefined ||
      (!this.context.isChannel(peerId) && onDisk[`legacy_${mid}`] !== undefined) ||
      startedAt <= (onDisk[`peer_${peerId}`] ?? -Infinity) ||
      (!!scope && !!marks.scopes?.some(([_peerId, filter, at]) => _peerId === peerId && startedAt <= at && isInMessageScope(scope, filter))) ||
      Object.keys(onDisk).some((mark) => {
        const prefix = `upto_${peerId}_`;
        return mark.startsWith(prefix) && serverId <= +mark.slice(prefix.length);
      });
  }

  private async setChannelCutoffOnDisk(peerId: PeerId, maxId: number, exact: boolean) {
    const user = this.context.getUser();
    const at = {...await this.getChannelCutoffsOnDisk()};
    const value = exact ? maxId : Math.max(at[peerId] ?? 0, maxId);
    if(value === (at[peerId] ?? 0)) return;
    if(value) at[peerId] = value;
    else delete at[peerId];
    await this.storage.set({[TRANSCRIPTIONS_CUTOFFS_KEY]: {user, at}});
  }

  private async getChannelCutoffsOnDisk(userId = this.context.getUser()) {
    const cutoffs = await this.readDisk(TRANSCRIPTIONS_CUTOFFS_KEY);
    return cutoffs && cutoffs.user === userId ? cutoffs.at : {};
  }

  private async getChannelCutoffOnDisk(peerId: PeerId, userId?: PeerId) {
    return (await this.getChannelCutoffsOnDisk(userId))[peerId] ?? 0;
  }

  private async isCutOffOnDisk(userId: PeerId, peerId: PeerId, mid: number) {
    if(!this.context.isChannel(peerId)) return false;
    return getServerMessageId(mid) <= await this.getChannelCutoffOnDisk(peerId, userId);
  }

  private async findTakenOnDisk(userId: PeerId, keys: FullMid[], values: StoredTranscription[]) {
    if(!keys.length) return [];
    const [marks, cutoffs] = await Promise.all([
      this.readDisk(TRANSCRIPTIONS_DELETED_KEY),
      this.getChannelCutoffsOnDisk(userId)
    ]);
    return keys.filter((key, idx) => {
      const {peerId, mid} = splitFullMid(key);
      const {startedAt = 0, message} = values[idx];
      return this.isDeletedIn(marks, userId, peerId, mid, startedAt, message) ||
        (this.context.isChannel(peerId) && getServerMessageId(mid) <= (cutoffs[peerId] ?? 0));
    });
  }

  private purgeTaken(keys: FullMid[]) {
    const userId = this.context.getUser();
    this.write(async() => {
      await this.storage.reloadIfChangedElsewhere(true);
      const values = await Promise.all(keys.map((key) => this.readDisk(key)));
      const kept = keys.filter((_, idx) => values[idx]);
      await this.deleteRecords(await this.findTakenOnDisk(userId, kept, values.filter(Boolean)));
    }, 'deletion');
  }

  // Capture startScope before recognition so a scoped deletion can still match the message if it has left the worker's cache.
  public set(peerId: PeerId, mid: number, transcription: LocalTranscription, startedAt: number, startScope?: MessageScope) {
    const key = makeFullMid(peerId, mid);
    const userId = this.context.getUser();
    const message = this.context.getMessage(peerId, mid);
    const scope = startScope ?? (message?._ === 'message' ? getMessageScope(message) : undefined);
    if(!this.canKeep(userId, peerId, mid, startedAt, scope)) return Promise.resolve();
    return this.write(async() => {
      if(
        !this.canKeep(userId, peerId, mid, startedAt, scope) ||
        await this.isClearedOnDiskSince(startedAt) ||
        await this.isDeletedOnDisk(userId, peerId, mid, startedAt, scope) ||
        await this.isCutOffOnDisk(userId, peerId, mid)
      ) return;
      const records: Partial<LocalTranscriptionsRecords> = {};
      records[key] = {...transcription, message: scope, startedAt};
      if(!this.context.isChannel(peerId)) records[getIndexKey(mid)] = key;
      await this.storage.set(records);
      if(await this.isClearedOnDiskSince(startedAt)) {
        await this.storage.delete(key);
        return;
      }

      (await this.getKeys()).add(key);
    });
  }

  private deleteWhere(
    filter: (peerId: PeerId, mid: number, key: FullMid) => boolean | Promise<boolean>,
    marks: string[] = [],
    scopes: ScopeMark[] = [],
    markOnDisk?: () => Promise<unknown>
  ) {
    return this.write(async() => {
      await this.storage.reloadIfChangedElsewhere(true);
      if(marks.length || scopes.length) await this.markDeletedOnDisk(marks, scopes);
      await markOnDisk?.();
      await this.deleteMatching(filter);
    }, 'deletion');
  }

  private async deleteMatching(filter: (peerId: PeerId, mid: number, key: FullMid) => boolean | Promise<boolean>) {
    this.keys.forget();
    const known = [...await this.getKeys(true)];
    const matches = await Promise.all(known.map((key) => {
      const {peerId, mid} = splitFullMid(key);
      return filter(peerId, mid, key);
    }));
    await this.deleteRecords(known.filter((_, i) => matches[i]));
  }

  private async deleteRecords(keys: FullMid[]) {
    this.keys.drop(keys);
    await Promise.all(keys.map((key) => {
      const {peerId, mid} = splitFullMid(key);
      return Promise.all([
        this.storage.delete(key),
        !this.context.isChannel(peerId) && this.storage.delete(getIndexKey(mid))
      ]);
    }));
  }

  private async findKept(keys: FullMid[]) {
    const present = await Promise.all(keys.map(async(key) => await this.readDisk(key) !== undefined));
    return keys.filter((_, i) => present[i]);
  }

  private async deleteByKeys<T>(items: T[], getKey: (item: T) => Promise<FullMid | undefined>, mayHold: Set<T>, getMark: (item: T) => string) {
    await this.storage.reloadIfChangedElsewhere(true);
    const keys = await Promise.all(items.map(getKey));
    const kept = new Set(await this.findKept([...new Set(keys.filter(Boolean))]));
    const marked = items.filter((item, i) => mayHold.has(item) || kept.has(keys[i]));
    if(!marked.length) return;
    // Mark deletions even when the disk has no transcript yet because another worker may still be transcribing the message.
    await this.markDeletedOnDisk(marked.map(getMark));
    await this.deleteRecords([...kept]);
  }

  public deleteMessages(peerId: PeerId, mids: number[]) {
    const {deleted} = this.getMarks();
    const keys = [...new Set(mids.map((mid) => makeFullMid(peerId, mid)))];
    keys.forEach((key) => deleted.add(key));
    const mayHold = new Set(keys.filter((key) => {
      const {mid} = splitFullMid(key);
      return !holdsNoTranscription(this.context.getMessage(peerId, mid));
    }));
    return this.write(
      () => this.deleteByKeys(keys, async(key) => key, mayHold, (key) => key),
      mayHold.size ? 'deletion' : undefined
    );
  }

  // Private-chat and basic-group message ids are unique within the account, so deletions without a chat can use the id index.
  public deleteLegacyMids(mids: number[]) {
    const unique = [...new Set(mids)];
    this.getMarks().deletions.deleteLegacyMids(new Set(unique));
    const mayHold = new Set(unique.filter((mid) => !holdsNoTranscription(this.context.getLegacyMessage?.(mid))));
    return this.write(() => this.deleteByKeys(unique, async(mid) => {
      const key = await this.readDisk(getIndexKey(mid));
      return key && !this.context.isChannel(splitFullMid(key).peerId) ? key : undefined;
    }, mayHold, (mid) => `legacy_${mid}`), mayHold.size ? 'deletion' : undefined);
  }

  public deletePeer(peerId: PeerId, maxId?: number) {
    this.getMarks().deletions.clearPeer(peerId, maxId);
    return this.deleteWhere(
      (_peerId, mid) => _peerId === peerId && (maxId === undefined || getServerMessageId(mid) <= maxId),
      [maxId === undefined ? `peer_${peerId}` : `upto_${peerId}_${maxId}`]
    );
  }

  public cutOffChannel(peerId: PeerId, maxId: number, exact?: boolean) {
    return this.deleteWhere(
      isCutOffBy(peerId, maxId),
      [],
      [],
      () => this.setChannelCutoffOnDisk(peerId, maxId, !!exact)
    );
  }

  public setAuthoritativeChannelCutoff(peerId: PeerId, maxId: number) {
    return this.write(async() => {
      await this.storage.reloadIfChangedElsewhere(true);
      if(maxId > await this.getChannelCutoffOnDisk(peerId)) await this.deleteMatching(isCutOffBy(peerId, maxId));
      await this.setChannelCutoffOnDisk(peerId, maxId, true);
    });
  }

  public deleteOf(peerId: PeerId, scope: MessageScopeFilter) {
    const filter = (message: Message.message | MessageScope) => isInMessageScope(message, scope);
    this.getMarks().deletions.deleteScoped(peerId, filter);
    return this.deleteWhere(async(_peerId, mid, key) => {
      if(_peerId !== peerId) return false;
      const message = this.context.getMessage(peerId, mid);
      if(message?._ === 'message') return filter(message);
      const kept = (await this.readDisk(key))?.message;
      return !!kept && filter(kept);
    }, [], [[peerId, scope, Date.now()]]);
  }

  public clear() {
    this.getMarks().deletions.clearAll();
    return this.write(async() => {
      await this.storage.reloadIfChangedElsewhere(true);
      const known = await this.getKeys();
      // the clear mark goes on the disk in the very write that clears the rest: written apart, a failed write would leave the earlier mark and a transcription started between would be kept
      const mark = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now()};
      this.seenCleared = mark[TRANSCRIPTIONS_CLEARED_KEY];
      // Keep deletion marks and cutoffs through Clear Cache because another worker can still start a transcript for a message they removed.
      const kept: StoredKey[] = [TRANSCRIPTIONS_DELETED_KEY, TRANSCRIPTIONS_CUTOFFS_KEY];
      await this.storage.clearAllBut([STORE_OWNER_KEY, ...kept], kept, mark);
      known.clear();
    }, 'all');
  }
}
