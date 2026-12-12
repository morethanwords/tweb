import type {AccountDatabase} from '@config/databases/state';
import {STORE_OWNER_KEY} from '@config/databases/state';
import {AppManager} from '@appManagers/manager';
import isLegacyMessageId from '@appManagers/utils/messageId/isLegacyMessageId';
import {getFloodWaitTime} from '@appManagers/utils/getFloodWaitTime';
import {WIDGET_POLL_DEFAULT_PERIOD, WIDGET_POLL_MAX_PERIOD, WIDGET_POLL_MIN_PERIOD} from '@appManagers/constants';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {FullMid, makeFullMid, splitFullMid} from '@appManagers/utils/messages/fullMid';
import createSerializedQueue from '@helpers/createSerializedQueue';
import clamp from '@helpers/number/clamp';
import makeError from '@helpers/makeError';
import noop from '@helpers/noop';
import withTimeout from '@helpers/schedulers/withTimeout';
import type {Message, MessageMedia} from '@layer';
import type {BroadcastEvents} from '@lib/rootScope';
import AppStorage from '@lib/storage';
import type {StoredWidgetHeight} from '@lib/widgetSandbox/sizing';

export type WidgetValues = Record<string, string>;

/** How long a widget's request waits for the bot's answer: twice the server's wait (WIDGET_RESPONSE_TIMEOUT). */
const WIDGET_REQUEST_TIMEOUT = 30e3;
// Keep the history filters' message fields on disk so a scoped deletion can match messages that are no longer loaded.
type WidgetMessageScope = Pick<Message.message, '_' | 'mid' | 'date' | 'fromId' | 'saved_peer_id' | 'reply_to'>;
type WidgetRecord = {values: WidgetValues, message?: WidgetMessageScope};
const HEIGHTS_KEY = 'heights';
// Store scope with heights too because a message can have a saved height without any widget storage.
type StoredHeight = [...StoredWidgetHeight, WidgetMessageScope?];
type WidgetStore = Record<FullMid, WidgetRecord> & {[HEIGHTS_KEY]: StoredHeight[], [STORE_OWNER_KEY]: UserId};
type ScopedDeletion = {at: number, filter: (message: Message.message) => boolean, taken?: Set<FullMid>};
type SharedStateCarrier = {peerId: PeerId, mid: number};
type SharedStatePoll = {
  request?: {promise: Promise<number>, carriers: Map<FullMid, SharedStateCarrier & {state: string}>},
  pending: Map<FullMid, SharedStateCarrier>,
  nextAt: number,
  period: number
};
const MAX_SCOPED_DELETIONS = 20;
const MAX_UNSETTLED_WRITES = 100;

/** The `localStorage` of HTML widgets: one area per message on disk, deleted with the message, the chat's history, the account and on "Clear cache". The framework enforces the 4 KB quota */
export default class AppWidgetsManager extends AppManager {
  private storage: AppStorage<WidgetStore, AccountDatabase>;
  private keys: Promise<Set<FullMid>>;
  private keysFor: PeerId;
  private clearedPeers = new Map<PeerId, number>();
  private clearedUpTo = new Map<PeerId, number>();
  private scopedDeletions = new Map<PeerId, ScopedDeletion[]>();
  private deletedLegacyMids = new Set<number>();
  private clearedAt = 0;
  /** Every write of the store runs one after another, after the ones before have gone to the database (AppStorage writes a moment after it is asked), so none lands after a later one */
  private writes = createSerializedQueue();
  private writesAsked = 0;
  private writesPending = 0;
  /** Reads on their way outside the writes: a write waits for them, or it would put over, or back, what they read (AppStorage keeps what a read brings in its cache) */
  private reads = new Set<Promise<unknown>>();
  private unsettledWrites: {operation: () => Promise<unknown>, takes?: 'deletion' | 'all', userId: PeerId}[] = [];
  private sending = new Map<FullMid, {values: WidgetValues, boundAt: number, userId: PeerId}>();
  private sentAs = new Map<FullMid, number>();
  private expiredQueries = new Map<FullMid, Promise<void>>();
  private sharedStatePolls = new Map<string, SharedStatePoll>();

  protected after() {
    this.storage = this.appStoragesManager.getBotStore('widgets');
  }

  public onWidgetMessageSent(peerId: PeerId, tempId: number, mid: number) {
    const tempKey = makeFullMid(peerId, tempId);
    this.sentAs.set(tempKey, mid);
    // what the tabs keep of it too, also in a tab that shows another account by now (it does not hear message_sent then);
    // sent ahead of message_sent, so the bubble built again starts from it
    this.rootScope.dispatchEventOfAccount(this.getAccountNumber(), 'widget_storage_remap', {accountNumber: this.getAccountNumber(), peerId, tempId, mid});
    const sending = this.getSending(tempKey);
    this.sending.delete(tempKey);
    if(sending) this.setWidgetStorage(peerId, mid, sending.values, sending.boundAt);
  }

  private getKeys() {
    const userId = this.appStoragesManager.getBotStoresUser();
    if(this.keysFor !== userId) this.keys = undefined;
    this.keysFor = userId;
    return this.keys ??= this.storage.getAllKeys().then((keys) => {
      return new Set(keys.filter((key) => key !== HEIGHTS_KEY && key !== STORE_OWNER_KEY) as FullMid[]);
    });
  }

  private write(operation: () => Promise<unknown>, takes?: 'deletion' | 'all') {
    const userId = this.appStoragesManager.getBotStoresUser();
    ++this.writesAsked;
    ++this.writesPending;
    return this.writes.enqueue(async() => {
      if(userId !== this.appStoragesManager.getBotStoresUser()) return;
      if(takes === 'all') this.unsettledWrites.length = 0;
      this.unsettledWrites.push({operation, takes, userId});
      if(await this.appStoragesManager.settleBotStore('widgets', userId)) {
        await this.runUnsettledWrites(userId);
      } else if(!takes) {
        this.unsettledWrites.pop();
      } else if(this.unsettledWrites.length > MAX_UNSETTLED_WRITES) {
        // * the oldest deletion, never "Clear cache": it can only be the first
        this.unsettledWrites.splice(this.unsettledWrites[0].takes === 'all' ? 1 : 0, 1);
      }
    }).then(noop, noop).finally(() => --this.writesPending);
  }

  private async runUnsettledWrites(userId: PeerId) {
    if(!this.unsettledWrites.length) return;
    await Promise.all(this.reads);
    for(let write: AppWidgetsManager['unsettledWrites'][number]; (write = this.unsettledWrites[0]);) {
      if(write.userId === userId) await write.operation().catch(noop);
      this.unsettledWrites.shift();
    }
  }

  private async read<K extends keyof WidgetStore>(key: K): Promise<WidgetStore[K]> {
    const userId = this.appStoragesManager.getBotStoresUser();
    await this.appStoragesManager.assertBotStoreSettled('widgets', userId);
    const asked = this.writesAsked;
    if(!this.writesPending && !this.unsettledWrites.length) {
      const reading = this.storage.get(key);
      this.reads.add(reading);
      const value = await reading.finally(() => this.reads.delete(reading));
      if(asked === this.writesAsked) return value;
    }

    return this.writes.enqueue(async() => {
      await this.appStoragesManager.assertBotStoreSettled('widgets', userId);
      await this.runUnsettledWrites(userId);
      return this.storage.get(key);
    }).catch((err: ApiError): WidgetStore[K] => {
      if(err?.type === 'STORAGE_OFFLINE') throw err;
      return undefined;
    });
  }

  public async getWidgetHeights() {
    const heights = await this.read(HEIGHTS_KEY).catch((): StoredHeight[] => undefined);
    return heights?.map((entry) => entry.slice(0, 3) as StoredWidgetHeight);
  }

  public setWidgetHeights(heights: StoredWidgetHeight[], limit: number, takenAt = Infinity) {
    return this.write(() => this.changeHeights((stored) => {
      const merged = new Map((stored ?? []).map((entry) => [entry[0], entry]));
      for(const [fullMid, height, layout] of heights) {
        const {peerId, mid} = splitFullMid(fullMid as FullMid);
        const message = this.appMessagesManager.getMessageByPeer(peerId, mid);
        const scope = message?._ === 'message' ? getWidgetMessageScope(message) : merged.get(fullMid)?.[3];
        if(!this.canKeepWidgetStorage(peerId, mid, takenAt, scope)) continue;
        merged.delete(fullMid);
        merged.set(fullMid, [fullMid, height, layout, scope]);
      }

      return [...merged.values()].filter(([fullMid]) => {
        const {peerId, mid} = splitFullMid(fullMid as FullMid);
        return mid > 0 && this.canKeepWidgetStorage(peerId, mid);
      }).slice(-limit);
    }));
  }

  private forgetHeights(filter: (peerId: PeerId, mid: number) => boolean) {
    return this.changeHeights((heights) => heights?.filter(([fullMid]) => {
      const {peerId, mid} = splitFullMid(fullMid as FullMid);
      return !filter(peerId, mid);
    }));
  }

  private async changeHeights(change: (heights: StoredHeight[] | undefined) => StoredHeight[] | undefined) {
    const heights = await this.storage.get(HEIGHTS_KEY);
    const changed = change(heights);
    if(changed && (!heights || changed.length !== heights.length || changed.some((entry, i) => entry !== heights[i]))) {
      await this.storage.set({[HEIGHTS_KEY]: changed});
    }
  }

  /** Throws while it cannot be read as the slot's user's: a widget that took that for an area that keeps nothing would write its area from nothing over what it keeps */
  public async getWidgetStorage(peerId: PeerId, mid: number): Promise<WidgetValues | undefined> {
    const key = makeFullMid(peerId, mid);
    if(!isSentMid(mid)) return this.getSending(key)?.values;
    return (await this.read(key))?.values;
  }

  private getSending(key: FullMid) {
    const sending = this.sending.get(key);
    return sending?.userId === this.appStoragesManager.getBotStoresUser() ? sending : undefined;
  }

  public async setWidgetStorage(peerId: PeerId, mid: number, values: WidgetValues, boundAt = Infinity): Promise<void> {
    const key = makeFullMid(peerId, mid);
    if(!isSentMid(mid)) {
      const sentAs = this.sentAs.get(key);
      if(sentAs !== undefined) return this.setWidgetStorage(peerId, sentAs, values, boundAt);
      const message = this.appMessagesManager.getMessageByPeer(peerId, mid) as Message.message;
      // as on disk: a writer from before a deletion that took the message neither writes nor clears (a newer one's stays)
      if(
        this.appMessagesManager.isMessageDeleted(peerId, mid) ||
        this.isWriterCleared(peerId, mid, boundAt, message && getWidgetMessageScope(message))
      ) return;
      if(Object.keys(values).length) this.sending.set(key, {values, boundAt, userId: this.appStoragesManager.getBotStoresUser()});
      else this.sending.delete(key);
      return;
    }

    if(!this.canKeepWidgetStorage(peerId, mid, boundAt)) return;
    return this.write(async() => {
      const message = this.appMessagesManager.getMessageByPeer(peerId, mid) as Message.message;
      const scope = message ? getWidgetMessageScope(message) : (await this.storage.get(key))?.message;
      const known = await this.getKeys();
      // again, with nothing to come between it and the write: "Clear cache" or a deletion may have come meanwhile; a
      // clear of the area (nothing left in it) is a write as much, which would take a newer widget's
      if(!this.canKeepWidgetStorage(peerId, mid, boundAt, scope)) return;
      if(!Object.keys(values).length) return this.deleteKeys([key]);
      known.add(key);
      await this.storage.set({[key]: {values, message: scope}});
    });
  }

  /** A widget's last commit comes as its bubble goes, and a deletion is one reason a bubble goes: written then, it would outlive the message. A height has no writer */
  private canKeepWidgetStorage(peerId: PeerId, mid: number, boundAt?: number, message?: WidgetMessageScope) {
    return isSentMid(mid) &&
      !this.appMessagesManager.isMessageDeleted(peerId, mid) &&
      !this.appMessagesManager.isMessageIdUnavailableByChannelCutoff(peerId, mid) &&
      !(this.deletedLegacyMids.has(mid) && !this.appPeersManager.isChannel(peerId)) &&
      !(getServerMessageId(mid) <= (this.clearedUpTo.get(peerId) ?? 0)) &&
      (boundAt === undefined ?
        !(this.clearedPeers.has(peerId) && !this.appMessagesManager.getMessageByPeer(peerId, mid)) :
        !this.isWriterCleared(peerId, mid, boundAt, message));
  }

  private isWriterCleared(peerId: PeerId, mid: number, boundAt: number, message?: WidgetMessageScope) {
    const key = makeFullMid(peerId, mid);
    return boundAt <= Math.max(this.clearedAt, this.clearedPeers.get(peerId) ?? 0) ||
      !!this.scopedDeletions.get(peerId)?.some(({at, filter, taken}) => boundAt <= at && (
        taken?.has(key) || (!!message && filter(message as Message.message))
      ));
  }

  private forgetSending(filter: (peerId: PeerId, mid: number) => boolean) {
    for(const key of this.sending.keys()) {
      const {peerId, mid} = splitFullMid(key);
      if(filter(peerId, mid)) this.sending.delete(key);
    }
  }

  private async deleteKeys(keys: FullMid[]) {
    const known = await this.getKeys();
    keys = keys.filter((key) => known.delete(key));
    await Promise.all(keys.map((key) => this.storage.delete(key)));
  }

  private deleteWhere(filter: (peerId: PeerId, mid: number) => boolean) {
    this.forgetSending(filter);
    return this.write(async() => {
      await this.forgetHeights(filter);
      const known = await this.getKeys();
      await this.deleteKeys([...known].filter((key) => {
        const {peerId, mid} = splitFullMid(key);
        return filter(peerId, mid);
      }));
    }, 'deletion');
  }

  public deleteWidgetStorage(peerId: PeerId, mids: number[]) {
    const gone = new Set(mids);
    this.forgetSending((_peerId, mid) => _peerId === peerId && gone.has(mid));
    this.tellTabsOfDeletion({peerId, mids});
    return this.write(async() => {
      await this.forgetHeights((_peerId, mid) => _peerId === peerId && gone.has(mid));
      await this.deleteKeys(mids.map((mid) => makeFullMid(peerId, mid)));
    }, 'deletion');
  }

  /** Server ids of private chats and basic groups are unique within the account, so they name the widgets without the chat (the chat may not be known here); a temporary one only within its chat, `peerId` */
  public deleteWidgetStorageByLegacyMids(mids: number[], peerId?: PeerId) {
    const temporary = new Set(mids.filter((mid) => !isSentMid(mid)));
    if(peerId && temporary.size) {
      this.forgetSending((_peerId, mid) => _peerId === peerId && temporary.has(mid));
      this.tellTabsOfDeletion({peerId, mids: [...temporary]});
    }

    const set = new Set(mids.filter((mid) => isSentMid(mid) && isLegacyMessageId(mid)));
    if(!set.size) return;
    set.forEach((mid) => this.deletedLegacyMids.add(mid));
    this.tellTabsOfDeletion({mids: [...set]});
    return this.deleteWhere((peerId, mid) => set.has(mid) && !this.appPeersManager.isChannel(peerId));
  }

  public deleteWidgetStorageOf(peerId: PeerId, filter: (message: Message.message) => boolean) {
    const deletions = this.scopedDeletions.get(peerId) ?? [];
    const scoped: ScopedDeletion = {at: Date.now(), filter};
    deletions.push(scoped);
    if(deletions.length > MAX_SCOPED_DELETIONS) deletions.shift();
    this.scopedDeletions.set(peerId, deletions);
    this.forgetSending((_peerId, mid) => {
      const message = _peerId === peerId && this.appMessagesManager.getMessageByPeer(peerId, mid);
      return !!message && message._ === 'message' && filter(message);
    });
    // Capture the loaded messages now because the history flush removes them before the queued write can inspect them.
    const loaded: number[] = [];
    for(const [mid, message] of this.appMessagesManager.getHistoryMessagesStorage(peerId)) {
      if(message._ === 'message' && filter(message)) loaded.push(mid);
    }

    return this.write(async() => {
      const known = await this.getKeys();
      const keys = [...known].filter((key) => splitFullMid(key).peerId === peerId);
      const records = await Promise.all(keys.map((key) => this.storage.get(key)));
      const heights = await this.storage.get(HEIGHTS_KEY);
      const mids = new Set([
        ...loaded,
        ...keys.filter((key, i) => records[i]?.message && filter(records[i].message as Message.message)).map((key) => splitFullMid(key).mid),
        ...(heights ?? [])
        .filter(([fullMid, , , scope]) => scope && splitFullMid(fullMid as FullMid).peerId === peerId && filter(scope as Message.message))
        .map(([fullMid]) => splitFullMid(fullMid as FullMid).mid)
      ]);
      const taken = scoped.taken = new Set([...mids].map((mid) => makeFullMid(peerId, mid)));
      if(!taken.size) return;
      // the tabs drop what they keep of them (storage.ts): nothing else tells them of a topic found deleted
      this.tellTabsOfDeletion({peerId, mids: [...mids]});
      await this.forgetHeights((_peerId, mid) => _peerId === peerId && mids.has(mid));
      await this.deleteKeys([...taken]);
    }, 'deletion');
  }

  public deletePeerWidgetStorage(peerId: PeerId, maxId?: number) {
    if(maxId === undefined) this.clearedPeers.set(peerId, Date.now());
    else this.clearedUpTo.set(peerId, Math.max(maxId, this.clearedUpTo.get(peerId) ?? 0));
    this.tellTabsOfDeletion({peerId, maxId});
    // up to a message: of sent ones only (a message being sent gets an id after it, though its temporary one, rounded,
    // falls within)
    return this.deleteWhere((_peerId, mid) => _peerId === peerId && (maxId === undefined || (isSentMid(mid) && getServerMessageId(mid) <= maxId)));
  }

  /**
   * A flood wait is not waited out: the widget learns it is rate limited. It goes once: an answer that may hide a request the bot already ran fails it, as the request carries nothing that tells a repeat from a new one,
   * and while one that failed by the deadline is still on its way, the message's next ones fail at once instead of going
   */
  public async getBotWidgetQueryAnswer(peerId: PeerId, mid: number, data: string) {
    if(!isSentMid(mid)) throw makeError('MESSAGE_ID_INVALID');
    const key = makeFullMid(peerId, mid);
    if(this.expiredQueries.has(key)) throw makeError('TIMEOUT', 'the request before it is still on its way');
    const request = this.apiManager.invokeApi('messages.getBotWidgetQueryAnswer', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid),
      query_type: {_: 'widgetQueryTypeData', pFlags: {}},
      data: new TextEncoder().encode(data)
    }, {floodMaxTimeout: 0, noRetry: true});
    const answer = await withTimeout(request, WIDGET_REQUEST_TIMEOUT);
    if(!answer) {
      const expired = request.then(noop, noop).finally(() => {
        if(this.expiredQueries.get(key) === expired) this.expiredQueries.delete(key);
      });
      this.expiredQueries.set(key, expired);
      throw makeError('TIMEOUT');
    }

    return answer;
  }

  /** Keeps the cadence for every tab of the account: resolves with when (Date.now(), ms) the next poll should go. A poll while a request is out joins it; one before the next may go asks nothing and writes nothing */
  public async pollWidgetPublicData(peerId: PeerId, mid: number, carriers: SharedStateCarrier[]): Promise<number> {
    const media = this.getWidgetMedia(peerId, mid);
    if(!media || !isSentMid(mid)) return Date.now() + WIDGET_POLL_DEFAULT_PERIOD * 1000;
    const key = media.widget_id === undefined ? undefined : '' + media.widget_id;
    let poll = key === undefined ? undefined : this.sharedStatePolls.get(key);
    if(!poll) {
      poll = {pending: new Map(), nextAt: 0, period: WIDGET_POLL_DEFAULT_PERIOD};
      if(key !== undefined) this.sharedStatePolls.set(key, poll);
    }

    const {request} = poll;
    if(request) {
      for(const carrier of carriers) {
        const fullMid = makeFullMid(carrier.peerId, carrier.mid);
        if(!request.carriers.has(fullMid)) request.carriers.set(fullMid, {...carrier, state: this.getWidgetSharedState(carrier)});
      }

      return request.promise;
    }

    for(const carrier of carriers) poll.pending.set(makeFullMid(carrier.peerId, carrier.mid), carrier);
    // Save these carriers for the next request. Replaying a previous answer now could overwrite a newer bot edit.
    if(Date.now() < poll.nextAt) return poll.nextAt;
    return this.askWidgetPublicData(peerId, mid, media, poll);
  }

  private getWidgetSharedState(carrier: SharedStateCarrier) {
    const carried = this.getWidgetMedia(carrier.peerId, carrier.mid);
    return carried && `${carried.widget_id}_${carried.public_data_hash || 0}`;
  }

  private askWidgetPublicData(peerId: PeerId, mid: number, media: MessageMedia.messageMediaWidget, poll: SharedStatePoll) {
    const carriers = new Map<FullMid, SharedStateCarrier & {state: string}>();
    for(const [fullMid, carrier] of poll.pending) carriers.set(fullMid, {...carrier, state: this.getWidgetSharedState(carrier)});
    poll.pending.clear();
    const asked = this.getWidgetSharedState({peerId, mid});
    const sent = {data: media.public_data ?? '', hash: media.public_data_hash || 0};
    const promise = this.apiManager.invokeApi('messages.getWidgetPublicData', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      msg_id: getServerMessageId(mid),
      hash: sent.hash
    }, {floodMaxTimeout: 0, noRetry: true}).then((result) => {
      const latest = result._ === 'messages.widgetPublicData' ? {data: result.data, hash: result.hash || 0} : sent;
      // An edit to the source message during the poll is newer than either server answer, including a not-modified answer.
      if(this.getWidgetSharedState({peerId, mid}) === asked) {
        const latestState = `${media.widget_id}_${latest.hash}`;
        const stale = [...carriers.values()].filter((carrier) => {
          const state = this.getWidgetSharedState(carrier);
          return state !== undefined && state === carrier.state && state.startsWith(media.widget_id + '_') && state !== latestState;
        }).map(({peerId, mid}) => ({peerId, mid}));
        if(stale.length) {
          this.appMessagesManager.setMessagesWidgetData(stale, {public_data: latest.data, public_data_hash: latest.hash});
        }
      }

      poll.period = clamp(result.period || WIDGET_POLL_DEFAULT_PERIOD, WIDGET_POLL_MIN_PERIOD, WIDGET_POLL_MAX_PERIOD);
      return poll.nextAt = Date.now() + poll.period * 1000;
    }, (err: ApiError) => {
      for(const [fullMid, {peerId, mid}] of carriers) if(!poll.pending.has(fullMid)) poll.pending.set(fullMid, {peerId, mid});
      const flood = getFloodWaitTime(err);
      return poll.nextAt = Date.now() + (flood.hasWaitTime ? flood.waitTime : poll.period) * 1000;
    });
    poll.request = {promise, carriers};
    const done = () => {
      if(poll.request?.promise === promise) poll.request = undefined;
    };
    promise.then(done, done);
    return promise;
  }

  private getWidgetMedia(peerId: PeerId, mid: number) {
    const media = (this.appMessagesManager.getMessageByPeer(peerId, mid) as Message.message)?.media;
    return media?._ === 'messageMediaWidget' ? media : undefined;
  }

  public deleteWidgetStorageByChannelCutoff(peerId: PeerId, availableMinId: number) {
    // the tabs take a server id (storage.ts), as with a history cleared up to a message
    this.tellTabsOfDeletion({peerId, maxId: getServerMessageId(availableMinId)});
    return this.deleteWhere((_peerId, mid) => _peerId === peerId && this.appMessagesManager.isMessageIdUnavailableByChannelCutoff(peerId, mid));
  }

  // Send this for every account because a tab showing another account misses its history_delete event.
  private tellTabsOfDeletion(deletion: Omit<BroadcastEvents['widget_storage_delete'], 'accountNumber'>) {
    this.rootScope.dispatchEvent('widget_storage_delete', {accountNumber: this.getAccountNumber(), ...deletion});
  }

  public clearWidgetStorage() {
    this.clearedAt = Date.now();
    this.sending.clear();
    this.tellTabsOfDeletion({});
    return this.write(async() => {
      const known = await this.getKeys();
      // whose the store is stays, not gone for a moment (AppStoragesManager.settleBotStore): what is kept from now on is
      // that user's too. With the passcode on it goes as well: the store is its slot's user's then, whoever that is, and
      // marked as the passcode goes off (settleBotStoresOfEverySlot). The rest goes from the disk, what this worker never
      // read too, and from what it keeps of it (AppStorage's cache): another may have deleted it from the store already
      await this.storage.clearAllBut(STORE_OWNER_KEY);
      known.clear();
    }, 'all');
  }
}

function getWidgetMessageScope(message: Message.message): WidgetMessageScope {
  return {_: 'message', mid: message.mid, date: message.date, fromId: message.fromId, saved_peer_id: message.saved_peer_id, reply_to: message.reply_to};
}

function isSentMid(mid: number) {
  return Number.isInteger(mid);
}
