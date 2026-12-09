import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import DialogsPlaceholder from '@helpers/dialogsPlaceholder';
import crossfadeContent, {STATUS_CROSSFADE_DURATION} from '@helpers/dom/crossfadeContent';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import attachPinnedDialogsReorder from '@components/dialogsPinnedReorder';
import throttle from '@helpers/schedulers/throttle';
import withTimeout from '@helpers/schedulers/withTimeout';
import mapDeleteWhere from '@helpers/mapDeleteWhere';
import noop from '@helpers/noop';
import {SequentialCursorFetcher, SequentialCursorFetcherResult} from '@helpers/sequentialCursorFetcher';
import windowSize from '@helpers/windowSize';
import type {AppDialogsManager} from '@lib/appDialogsManager';
import type {DialogDom, DialogElement} from '@components/dialogElement';
import {ReadingManagers} from '@lib/managers';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import getDialogIndexKey from '@appManagers/utils/dialogs/getDialogIndexKey';
import {isForumTopic} from '@appManagers/utils/dialogs/isDialog';
import {logger} from '@lib/logger';
import rootScope from '@lib/rootScope';
import {AnyDialog} from '@lib/storages/dialogs';
import {MonoforumDialog} from '@lib/storages/monoforumDialogs';
import Scrollable from '@components/scrollable';
import SortedDialogList, {type SortedDialogListItem} from '@components/sortedDialogList';
import type {DeferredSortedVirtualListItem} from '@components/deferredSortedVirtualList';
import {AutonomousDialogList} from '@components/autonomousDialogList/dialogs';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import deepEqual from '@helpers/object/deepEqual';
import {isBootSnapshotShown, onChatListFirstPage, onChatListSwitch, onSnapshotGone} from '@lib/bootSnapshot';


export const DIALOG_LOAD_COUNT = 20;
// * how long a list's first page may take before its skeleton is brought in (the app's first page, a list built again)
export const DIALOGS_PLACEHOLDER_DELAY = 200;
const NOT_IMPLEMENTED_ERROR = new Error('not implemented');
const LATE = Symbol('late');

/**
 * Calls `onLate` once `loading` is late (`DIALOGS_PLACEHOLDER_DELAY`) - and again whenever `retrigger` calls the check it
 * is handed, if it is still late then - while `loading` is on its way and `isValid()` holds
 * @returns settles once `loading` has, or once it is late, whichever is first
 */
export function whenLate({loading, isValid, onLate, retrigger}: {
  loading: Promise<unknown>,
  isValid: () => boolean,
  onLate: () => void,
  retrigger?: (check: () => void) => void
}) {
  let waiting = true, late = false;
  const check = () => {
    if(waiting && late && isValid()) onLate();
  };

  const loaded = loading.then(noop, noop);
  loaded.then(() => waiting = false);
  retrigger?.(check);

  return withTimeout(loaded, DIALOGS_PLACEHOLDER_DELAY, LATE).then((result) => {
    if(result === LATE) {
      late = true;
      check();
    }
  });
}

/**
 * Shows the peer's ongoing activity in place of the last message. Applied both
 * from the `peer_typings` event and when a dialog element is (re)built, since a
 * row created while the peer is already typing gets no event of its own.
 *
 * Returns whether the row is left showing an activity that can no longer be
 * rendered, i.e. the caller has to put the last message back.
 */
export async function setDialogTyping({dom, peerId, threadId, animate}: {
  dom: DialogDom,
  peerId: PeerId,
  threadId?: number,
  /** crossfade from the last message - not on a row being built */
  animate?: boolean
}) {
  // * not the one still fading out after the last activity (`crossfadeContent`)
  const getTypingElement = () => dom.lastMessageSpan.querySelector(':scope > .peer-typing-container') as HTMLElement;
  const oldTypingElement = getTypingElement();
  const newTypingElement = await hotReloadGuard.appImManager.getPeerTyping(peerId, oldTypingElement, threadId);
  if(newTypingElement) {
    if(!oldTypingElement) {
      // * a call as quick as this one may have put its own in meanwhile: this one is an update of it
      crossfadeContent(
        dom.lastMessageSpan,
        newTypingElement,
        getTypingElement() ? 'update' : animate ? 'crossfade' : 'replace',
        {duration: STATUS_CROSSFADE_DURATION}
      );
      dom.lastMessageSpan.classList.add('user-typing');
      // * what keeps the subtitle off the row while the activity lasts
      dom.showsActivity = true;
    }

    return false;
  }

  // * the row shows an activity that can no longer be rendered — its last message has to come back
  return !!oldTypingElement;
}

type DialogKey = any;
type DeferredItem = DeferredSortedVirtualListItem<SortedDialogListItem>;
// * applies what an event changed to a row (`noteRowsChange`)
export type RowsChangeApply = (key: DialogKey, dialogElement: DialogElement) => void;
// * what a change of rows (`noteRowsChange`) is of
export type RowsChangeName = 'active' | 'folderTags' | 'folderUnread' | 'mute' | 'user' | 'call' | 'streamed' | 'autoDelete';
type RowsChange = {seq: number, name: RowsChangeName, key?: DialogKey, apply: RowsChangeApply};

/**
 * Whether painting a row with a dialog (`paintRow`) paints anew what a change of the name shows: the last message and
 * the unread state, with the mute, the folders' tags and the archive's counts (`setUnreadMessages`), and the timer
 * (`paintRowState`) - a change kept from before such a painting is not applied over it. What the dialog does not carry
 * (the open chat, a user's status, a call, a streamed draft) is not painted by it: the change is applied after it all the
 * same, if it is newer than what the row was built from
 */
const REPAINTED_CHANGES: {[name in RowsChangeName]: boolean} = {
  active: false,
  folderTags: true,
  folderUnread: true,
  mute: true,
  user: false,
  call: false,
  streamed: false,
  autoDelete: true
};

// * lets go of what was kept for the pages asked for at `since` or before (`pendingEvents`, `pendingChanges`)
function dropKeptUntil<K>(kept: Map<K, {seq: number}>, since: number) {
  kept && mapDeleteWhere(kept, (key) => kept.get(key).seq <= since);
}
export type PossibleDialog = AnyDialog | MonoforumDialog;

export type BaseConstructorArgs = {
  appDialogsManager: AppDialogsManager;
};

export type LoadDialogsInnerArgs = {
  offsetIndex?: number;
  removePlaceholder?: boolean;
  canFinish: () => boolean;
};

export class AutonomousDialogListBase<T extends PossibleDialog = PossibleDialog> {
  public sortedList: SortedDialogList;
  public scrollable: Scrollable;
  public loadedDialogsAtLeastOnce: boolean;
  public needPlaceholderAtFirstTime: boolean;
  // protected offsets: {top: number, bottom: number};
  protected indexKey: ReturnType<typeof getDialogIndexKey>;
  protected sliceTimeout: number;
  protected managers: ReadingManagers;
  protected appDialogsManager: AppDialogsManager;
  protected listenerSetter: ListenerSetter;
  protected middlewareHelper: MiddlewareHelper;
  protected loadDialogsPromise: Promise<{cached: boolean, renderPromise: AutonomousDialogList['loadDialogsRenderPromise']}>;
  protected loadDialogsRenderPromise: Promise<void>;
  protected placeholder: DialogsPlaceholder;
  protected log: ReturnType<typeof logger>;
  protected placeholderOptions: ConstructorParameters<typeof DialogsPlaceholder>[0];
  // * what keeps the skeleton over the rows while they are not seen (`placeholderUntilShown`)
  private placeholderHold: Promise<void>;

  /**
   * The order of a page's data and the events' (`commitPage`). Every event that brings a dialog, or takes one away,
   * is counted (`eventSeq`), and every request of a page too: a page is read at its own count, so of two pages on
   * their way the later one is newer, and a row shows the data of a count - the page's or the event's that painted it
   * last (`rowSeqs`). What is newer wins, and nothing else decides it.
   * Kept lazily - a list is also made without its constructor (the tests)
   */
  private eventSeq: number;
  private rowSeqs: Map<DialogKey, number>;
  // * what the events brought while a page was on its way (no dialog: one taken away), by key: its commit reconciles them
  private pendingEvents: Map<DialogKey, {seq: number, dialog?: T}>;
  private pagesInFlight: Set<{since: number}>;
  // * the count of the event each row being built to go in by itself is for (`addOrDeleteDialogIfNeeded`)
  private rowsBeingAdded: Map<DialogKey, number>;
  /**
   * What the events changed of the rows' look with no dialog to bring (`noteRowsChange`) while a page was on its way, in
   * the order they came: a row the page builds or paints with older data gets them after it - those a painting puts in
   * itself (`REPAINTED_CHANGES`) only if they are newer than that painting's data, the rest if newer than the row's build
   */
  private pendingChanges: Map<string, RowsChange>;
  /**
   * The count of the latest change of each name (`noteRowsChange`), of every row and of single rows: a change kept for a
   * row is not applied over a newer one of its name, which may come while the row is being painted
   */
  private changeSeqs: Map<string, {all?: number, rows: Map<DialogKey, number>}>;
  // * the kept changes waiting for a row's painting to end (`applyPendingChanges`)
  private changesAwaitingPaint: number;
  private paintedDialogs: WeakMap<object, PossibleDialog>;
  // * a page of the list has come since it was last cleared: events put rows into it only then (`updateDialog`)
  protected pageFetched: boolean;

  protected cursorFetcher = new SequentialCursorFetcher((cursor: number) => this.loadDialogs(cursor));
  protected hasReachedTheEnd = false;

  protected skipMigrated = true;

  private refetchTimeout: number;

  // * the list holds every row it has: its length is the list's own, not a page's
  public get isLoadedToTheEnd() {
    return this.hasReachedTheEnd;
  }

  public requestItemForIdx = (idx: number, itemsLength?: number) => {
    this.cursorFetcher.fetchUntil(idx + 1, itemsLength);
  }

  public onListShrinked = () => {
    const items = this.sortedList.getSortedItems();
    const last = items[items.length - 1];

    this.cursorFetcher.setFetchedItemsCount(items.length);
    this.cursorFetcher.setNeededCount(items.length);
    this.cursorFetcher.setCursor(last?.index);

    // Make sure the current request is canceled so the cursor is not overriden to a bigger page
    this.loadDialogsDeferred?.reject();
  }

  constructor({appDialogsManager}: BaseConstructorArgs) {
    this.log = logger('CL');
    this.managers = rootScope.managers;
    this.listenerSetter = new ListenerSetter();
    this.middlewareHelper = getMiddleware();
    this.appDialogsManager = appDialogsManager;
  }

  public setIndexKey(indexKey: AutonomousDialogListBase['indexKey']) {
    this.indexKey = indexKey;
    this.sortedList.indexKey = indexKey;
  }

  protected deleteDialogByKey(key: DialogKey) {
    this.rowSeqs?.delete(key);
    this.rowsBeingAdded?.delete(key);
    this.changeSeqs?.forEach(({rows}) => rows.delete(key));
    this.sortedList.delete(key);
  }

  /**
   * An event took the dialog away from the list (dropped, a draft that was all it had gone): a page asked for before
   * it does not bring it back
   */
  public dropDialog(key: DialogKey) {
    this.noteEvent(key);
    this.deleteDialogByKey(key);
  }

  /**
   * A draft of the dialog changed: the row shows it, or goes with it when the draft was all the dialog had
   * (`dialog_draft`'s `drop`)
   */
  public onDraftChange(dialog: T, drop: boolean) {
    if(drop) {
      this.dropDialog(this.getDialogKey(dialog));
    } else {
      this.updateDialog(dialog);
    }
  }

  public deleteDialog(dialog: T) {
    return this.deleteDialogByKey(this.getDialogKey(dialog));
  }

  /**
   * @returns Returns `true` if a new dialog was just added
   */
  private addOrDeleteDialogIfNeeded(dialog: T, key: any, seq: number) {
    if(!this.canUpdateDialog(dialog)) {
      this.deleteDialog(dialog);
      return false;
    }

    if(!this.sortedList.has(key)) {
      // * the row goes in only if no newer event of its chat (one taking it away above all) came while it was built,
      // * and the list was not cleared meanwhile (`rowsBeingAdded`)
      const adding = this.rowsBeingAdded ??= new Map();
      adding.set(key, seq);
      const isLatest = () => adding.get(key) === seq;
      const done = () => isLatest() && adding.delete(key);
      this.sortedList.add(key, isLatest).then(done, done);
      return true;
    }

    return false;
  }

  public updateDialog(dialog: T) {
    const seq = this.noteEvent(this.getDialogKey(dialog), dialog);
    // * no page has come yet (the first start's waits for the server): the page brings the dialog in its place, with
    // * what this event brought if it is newer (`commitPage`) - one put in by itself, at the top of the empty list,
    // * would be pushed down by the page a moment later
    if(!this.pageFetched) {
      return;
    }

    this.applyDialogUpdate(dialog, seq);
  }

  /**
   * Puts the dialog an event brought into the list, paints its row with it, or takes it out
   * @param seq the event's place in the list's count of them (`noteEvent`)
   */
  protected applyDialogUpdate(dialog: T, seq: number) {
    const key = this.getDialogKey(dialog);
    if(this.addOrDeleteDialogIfNeeded(dialog, key, seq)) {
      // * built from the worker's copy, which is the event's or newer
      this.getRowSeqs().set(key, seq);
      return;
    }

    const dialogElement = this.getDialogElement(key);
    if(!dialogElement) {
      return;
    }

    this.paintRow(key, dialogElement, dialog, seq);
    this.sortedList.update(key);
  }

  /**
   * Counts an event that brought the dialog of the key (none: took it away), and keeps what it brought while a page is
   * on its way, for that page's commit to reconcile
   */
  private noteEvent(key: DialogKey, dialog?: T) {
    const seq = this.nextEventSeq();
    // * a row an older event is building is let go of: this one decides (`addOrDeleteDialogIfNeeded`)
    this.rowsBeingAdded?.delete(key);
    if(this.pagesInFlight?.size) {
      (this.pendingEvents ??= new Map()).set(key, {seq, dialog});
    }

    return seq;
  }

  /**
   * A row was painted by an event with what the dialog carries not (a streamed draft): a page asked for before does not
   * put its last message back over it
   */
  protected markRowUpdated(key: DialogKey) {
    this.getRowSeqs().set(key, this.nextEventSeq());
  }

  private nextEventSeq() {
    return this.eventSeq = (this.eventSeq || 0) + 1;
  }

  private getRowSeqs() {
    return this.rowSeqs ??= new Map();
  }

  /**
   * An event changed what rows show with no dialog of its own to bring (the auto-delete timer, a forum's mute, the
   * folders' tags, the peer's status): the caller repaints the rows the list holds, and this keeps the change for a row
   * a page on its way builds or paints with data older than it - `apply` is run on that row after it (`commitPage`)
   * @param name what the change is of: a later change of the same name and key replaces it
   * @param key the row's, or none for every row
   */
  public noteRowsChange(name: RowsChangeName, apply: RowsChangeApply, key?: DialogKey) {
    const seq = this.nextEventSeq();
    const inFlight = !!this.pagesInFlight?.size;
    if(key === undefined) {
      this.getChangeSeqs(name).all = seq;
    } else if(inFlight || this.changesAwaitingPaint || this.sortedList.has(key)) {
      // * only for a row a kept change may still be applied to
      this.getChangeSeqs(name).rows.set(key, seq);
    }

    if(inFlight) {
      const changes = this.pendingChanges ??= new Map();
      const id = key === undefined ? name : `${name}\u0000${key}`;
      // * kept in the order they came
      changes.delete(id);
      changes.set(id, {seq, name, key, apply});
    }

    return seq;
  }

  private getChangeSeqs(name: RowsChangeName) {
    const changeSeqs = this.changeSeqs ??= new Map();
    let seqs = changeSeqs.get(name);
    if(!seqs) changeSeqs.set(name, seqs = {rows: new Map()});
    return seqs;
  }

  /**
   * Whether nothing newer replaced the change on the row: no change of the same name came for it after this one, and,
   * for one a painting puts in itself (`REPAINTED_CHANGES`), the row was not painted since with newer data - a later
   * page's or event's, which carry it
   */
  private isLatestChange(change: RowsChange, key: DialogKey) {
    const seqs = this.changeSeqs?.get(change.name);
    const paintedSeq = REPAINTED_CHANGES[change.name] ? this.rowSeqs?.get(key) ?? 0 : 0;
    return Math.max(seqs?.all ?? 0, seqs?.rows.get(key) ?? 0, paintedSeq) <= change.seq;
  }

  /**
   * Applies what an event changed to the row of the key (none: to every row), and keeps it for the rows pages on their
   * way are building (`noteRowsChange`)
   */
  public changeRows(name: RowsChangeName, apply: RowsChangeApply, key?: DialogKey) {
    this.noteRowsChange(name, apply, key);
    if(key !== undefined) {
      const dialogElement = this.getDialogElement(key);
      dialogElement && apply(key, dialogElement);
      return;
    }

    this.sortedList.getAllDialogElementsMap().forEach((dialogElement, key) => apply(key, dialogElement));
  }

  /**
   * The changes of the events after `seq` - the count of the data the row was just built or painted with
   * @param painted the painting of the row with that data: the changes go over it once it is done
   * @param builtSeq the count of the data the row was built from, when it was painted with newer: what the painting
   * does not paint anew (`REPAINTED_CHANGES`) is applied if it is newer than that
   */
  private applyPendingChanges(
    key: DialogKey,
    dialogElement: DialogElement,
    seq: number,
    painted?: Promise<unknown>,
    builtSeq = seq
  ) {
    const changes: RowsChange[] = [];
    this.pendingChanges?.forEach((change) => {
      if(change.seq > (REPAINTED_CHANGES[change.name] ? seq : builtSeq) && (change.key === undefined || change.key === key)) {
        changes.push(change);
      }
    });

    if(!changes.length) {
      return;
    }

    // * the latest when they are applied: a change of their name, or a newer painting, that came meanwhile wins over them
    const apply = () => changes.forEach((change) => this.isLatestChange(change, key) && change.apply(key, dialogElement));
    if(!painted) {
      apply();
      return;
    }

    // * only to the row the list still holds, in the account session it was painted in: cleared (another folder, an
    // * account switch) or replaced meanwhile, it is no longer the list's, and the session's managers no longer the tab's
    const session = getManagersSession(bindManagersToSession(this.managers));
    this.changesAwaitingPaint = (this.changesAwaitingPaint || 0) + 1;
    const onPainted = () => {
      --this.changesAwaitingPaint;
      if(!isSessionLeaving(session) && this.getDialogElement(key) === dialogElement) apply();
      if(!this.pagesInFlight?.size) this.pruneChangeSeqs();
    };
    painted.then(onPainted, onPainted);
  }

  /**
   * Paints the row's unread state with the dialog `lookup` brings, if it brings one: an event changed what it shows with
   * no dialog of its own (`changeRows`)
   */
  public paintUnreadFrom(lookup: Promise<PossibleDialog>, dialogElement: DialogElement) {
    lookup.then((dialog) => {
      if(dialog) this.appDialogsManager.setUnreadMessagesN({dialog, dialogElement});
    }, noop);
  }

  /**
   * What a row shows of the dialog apart from its last message and unread state (`setLastMessageN`), painted again when
   * a page or an event brings the dialog newer
   */
  protected paintRowState(dialogElement: DialogElement, dialog: PossibleDialog) {}

  /** The list's first page since it was last cleared is in: what waited for it to stand over its rows goes in with it */
  protected onFirstPageCommitted() {}

  // * the dialog each row was last painted with, by the page or the event that brought it
  private getPaintedDialogs() {
    return this.paintedDialogs ??= new WeakMap();
  }

  /**
   * @param builtSeq the count of the data the row was built from, if older (`applyPendingChanges`)
   */
  private paintRow(key: DialogKey, dialogElement: object, dialog: PossibleDialog, seq: number, builtSeq?: number) {
    this.getRowSeqs().set(key, seq);
    const promise = this.paintRowWith(dialogElement, dialog);
    this.applyPendingChanges(key, dialogElement as DialogElement, seq, promise, builtSeq);
    return promise;
  }

  private paintRowWith(dialogElement: object, dialog: PossibleDialog) {
    this.getPaintedDialogs().set(dialogElement, dialog);
    this.paintRowState(dialogElement as DialogElement, dialog);
    return this.appDialogsManager.setLastMessageN({
      dialog: dialog as AnyDialog,
      dialogElement: dialogElement as DialogElement,
      setUnread: true
    });
  }

  /**
   * Paints the rows built for a page with what an event brought of their chats after the page was read, and waits for
   * that to be in before the page is committed: a row never goes into the list showing the preview the event replaced
   * (its new one may wait for media, or a sender's name). Again for an event that comes while they are painted
   * @param shownSeqs the count of the data each built row shows, where newer than the page's
   */
  private async paintBuiltRows(built: Map<DialogKey, DeferredItem>, shownSeqs: Map<DialogKey, number>, since: number) {
    // * a monoforum's rows are read off the worker's own copies (createItemForKey): an event is applied after the page
    if(this.sortedList.monoforumParentPeerId) {
      return;
    }

    for(;;) {
      const paints: Promise<unknown>[] = [];
      built.forEach((item, key) => {
        const event = this.pendingEvents?.get(key);
        if(
          !event?.dialog ||
          event.seq <= (shownSeqs.get(key) ?? since) ||
          item.value.type !== 'dialog' ||
          !this.isDialogOfList(event.dialog as T)
        ) {
          return;
        }

        shownSeqs.set(key, event.seq);
        paints.push(this.paintRowWith(item.value.value, event.dialog).catch(noop));
      });

      if(!paints.length) {
        return;
      }

      await Promise.all(paints);
    }
  }

  /**
   * Whether a dialog an event brought belongs to this list at all, wherever its place - by the rule its pages are read
   * by, so an event never takes out a row a page brought: a page's row built before the event took it out of the list
   * is let go of (`commitPage`), a row the list holds is taken out (`canUpdateDialog`)
   */
  protected isDialogOfList(dialog: T) {
    return true;
  }

  /**
   * The one place a page's dialogs meet the events' - every page goes in here, the first one, the 500 ms refetch of
   * it, the server's after the cached one, the next ones. For each dialog of the page the newest data the list knows
   * is taken: the page's, read at `since`, unless an event brought the dialog (or took it away) after that. A row the
   * list holds is painted with it only if the row shows older data, a new row is built from it, and the events the
   * list could not apply when they came (before its first page, a chat under its last row) are applied after the page
   * @param built the rows built for the page's dialogs the list did not hold when it was being built
   * @param paintedSeqs the count of the data each built row is painted with, where newer than the page's
   * (`paintBuiltRows`): an event that came after it, before the commit, is painted here
   */
  private commitPage(
    dialogs: PossibleDialog[],
    built: Map<DialogKey, DeferredItem>,
    paintedSeqs: Map<DialogKey, number>,
    since: number,
    totalCount: number
  ) {
    const rowSeqs = this.getRowSeqs();
    const pendingEvents = this.pendingEvents;
    const isMonoforum = !!this.sortedList.monoforumParentPeerId;
    const handledKeys = new Set<DialogKey>();
    const toAdd: DeferredItem[] = [];
    const toDiscard: DeferredItem[] = [];

    for(const pageDialog of dialogs) {
      const key = this.getDialogKey(pageDialog as T);
      const item = built.get(key);
      const event = pendingEvents?.get(key);
      const fresher = event && event.seq > since ? event : undefined;
      const dialog: PossibleDialog = fresher ? fresher.dialog : pageDialog;
      const seq = fresher ? fresher.seq : since;
      handledKeys.add(key);

      if(this.sortedList.has(key)) {
        // * an event put the row in meanwhile: what it was built from is newer than the page's copy
        if(item) toDiscard.push(item);
        const dialogElement = this.sortedList.getDialogElement(key);
        if(
          !dialog ||
          !dialogElement ||
          (rowSeqs.get(key) ?? 0) > seq ||
          // * a monoforum's rows are read off the worker's own copies (createItemForKey): its events keep them
          isMonoforum
        ) {
          continue;
        }

        if(deepEqual(this.getPaintedDialogs().get(dialogElement), dialog)) {
          rowSeqs.set(key, seq);
          continue;
        }

        this.paintRow(key, dialogElement, dialog, seq);
        this.sortedList.update(key, undefined, dialog);
        continue;
      }

      if(!item) {
        // * neither held nor built: the row was there when the page was built and an event took it out meanwhile (a
        // * chat gone under the last row) - that event is applied after the page, which may reach its place
        handledKeys.delete(key);
        continue;
      }

      if(!dialog || (fresher && !this.isDialogOfList(fresher.dialog))) {
        // * an event took the dialog out of the list after the page was read
        toDiscard.push(item);
        continue;
      }

      if(fresher) {
        if(isMonoforum) {
          // * built from the worker's copy, which may be older than the event: the event is applied after the page
          toDiscard.push(item);
          handledKeys.delete(key);
          continue;
        }

        // * in its place by the event's dialog - painted with it already (`paintBuiltRows`), or below
        item.index = getDialogIndex(dialog, this.indexKey);
      }

      // * the page's row goes in with the newest data: one an event is building for the key meanwhile does not
      this.rowsBeingAdded?.delete(key);
      if(item.value.type !== 'dialog') {
        rowSeqs.set(key, seq);
      } else if(seq > (paintedSeqs.get(key) ?? since)) {
        // * an event came after the built rows were last painted (`paintBuiltRows`): the row is painted with it now,
        // * and only then counted as showing it
        this.paintRow(key, item.value.value, dialog, seq, since);
      } else {
        rowSeqs.set(key, seq);
        this.getPaintedDialogs().set(item.value.value, dialog);
        // * what the events changed after the page was read, which the row built from it lacks - what a painting
        // * replaces, after the data it shows
        this.applyPendingChanges(key, item.value.value, seq, undefined, since);
      }

      toAdd.push(item);
    }

    this.sortedList.discardItems(toDiscard);
    this.loadedDialogsAtLeastOnce = true;
    const isFirstPage = !this.pageFetched;
    this.pageFetched = true;
    this.sortedList.addDeferredItems(toAdd, totalCount);
    if(isFirstPage) {
      this.onFirstPageCommitted();
    }

    if(!pendingEvents) {
      return;
    }

    for(const [key, event] of pendingEvents) {
      if(
        event.seq <= since ||
        handledKeys.has(key) ||
        (rowSeqs.get(key) ?? 0) >= event.seq
      ) {
        continue;
      }

      if(event.dialog) {
        this.applyDialogUpdate(event.dialog, event.seq);
      } else if(this.sortedList.has(key)) {
        this.deleteDialogByKey(key);
      }
    }
  }

  private clearPendingEvents() {
    this.pendingEvents?.clear();
    this.pendingChanges?.clear();
  }

  // * a page is done with: the events kept for it alone go
  private endPageFlight(flight: {since: number}) {
    const pagesInFlight = this.pagesInFlight;
    if(!pagesInFlight?.delete(flight)) {
      return;
    }

    if(!pagesInFlight.size) {
      this.clearPendingEvents();
      this.pruneChangeSeqs();
      return;
    }

    const since = Math.min(...[...pagesInFlight].map((flight) => flight.since));
    dropKeptUntil(this.pendingEvents, since);
    dropKeptUntil(this.pendingChanges, since);
  }

  // * nothing kept is waiting to be applied: the counts of the rows the list does not hold go
  private pruneChangeSeqs() {
    if(this.changesAwaitingPaint) {
      return;
    }

    this.changeSeqs?.forEach(({rows}) => mapDeleteWhere(rows, (key) => !this.sortedList.has(key)));
  }

  protected canUpdateDialog(dialog: T) {
    // * no page has come yet: the page brings the dialog in its place (`updateDialog`)
    if(!this.pageFetched || !this.isDialogOfList(dialog)) {
      return false;
    }

    const sortedItems = this.sortedList.getSortedItems();
    const last = sortedItems[sortedItems.length - 1];

    const bottomIndex = last?.index;
    const dialogIndex = getDialogIndex(dialog, this.indexKey);

    return !last || dialogIndex >= bottomIndex || this.hasReachedTheEnd;
  }

  public onChatsScroll() {
    this.requestItemForIdx(0);
  };

  protected onScrolledBottom() {
    this.cursorFetcher.tryToFetchMore();
  }

  public createPlaceholder(): DialogsPlaceholder {
    const placeholder = this.placeholder = new DialogsPlaceholder(this.placeholderOptions);
    const getRectFrom = this.getRectFromForPlaceholder();
    placeholder.attach({
      container: this.sortedList.list.parentElement,
      getRectFrom,
      onRemove: () => {
        if(this.placeholder === placeholder) {
          this.placeholder = undefined;

          // The dialogs placeholder is a little taller than the container, so we need to update the scrollbar
          this.scrollable?.onScroll?.();
        }
      },
      blockScrollable: this.scrollable
    });

    return placeholder;
  }

  private loadDialogsDeferred: CancellablePromise<SequentialCursorFetcherResult<number>>;

  private async loadDialogs(offsetIndex?: number) {
    this.loadDialogsDeferred?.reject();
    const deferred = this.loadDialogsDeferred = deferredPromise();

    this.loadDialogsInner({offsetIndex, canFinish: () => !deferred.isRejected})
    .then(
      deferred.resolve.bind(deferred),
      deferred.reject.bind(deferred)
    )
    .finally(() => {
      this.detachPlaceholder();
    });

    return this.loadDialogsDeferred;
  }

  public getDialogKey(dialog: T): DialogKey {
    throw NOT_IMPLEMENTED_ERROR;
  }

  public getDialogKeyFromElement(element: HTMLElement): DialogKey {
    throw NOT_IMPLEMENTED_ERROR;
  }

  public getRectFromForPlaceholder(): Parameters<DialogsPlaceholder['attach']>[0]['getRectFrom'] {
    throw NOT_IMPLEMENTED_ERROR;
  }

  public getDialogFromElement(element: HTMLElement): Promise<T> {
    throw NOT_IMPLEMENTED_ERROR;
  }

  protected getFilterId(): number {
    throw NOT_IMPLEMENTED_ERROR;
  }

  /**
   * @param overRows over the rows the list has too: they are not seen (`placeholderUntilShown`)
   */
  public checkForDialogsPlaceholder(overRows?: boolean) {
    // * nor over the list the last session left, painted at the start (lib/bootSnapshot)
    if(this.placeholder || (this.loadedDialogsAtLeastOnce && !overRows) || isBootSnapshotShown()) return;

    this.placeholder = this.createPlaceholder();
  }

  // * the skeleton goes, over the rows come - unless it is held over them while they are not seen (`placeholderUntilShown`)
  protected detachPlaceholder() {
    if(!this.placeholderHold) {
      this.placeholder?.detach(this.sortedList?.itemsLength() || 0);
    }
  }

  /**
   * The list is held unseen until `shown` settles (`AppDialogsManager.listGate`: the folders' tabs not in yet, or which
   * folder comes first not known): once that is late, the skeleton is seen in the list's place until then, whether its
   * page came or not - and again if the snapshot of the list over it went meanwhile. The hold outlives the list's
   * clearing (`clear`: the start opens its first folder after it is armed), not the list
   */
  public placeholderUntilShown(shown: Promise<unknown>, isValid: () => boolean) {
    const hold = this.placeholderHold = shown.then(noop, noop).then(() => {
      if(this.placeholderHold !== hold) return;
      this.placeholderHold = undefined;
      // * a page on its way lets go of it when it comes
      if(!this.pagesInFlight?.size) this.detachPlaceholder();
    });

    whenLate({
      loading: shown,
      isValid: () => this.placeholderHold === hold && isValid(),
      onLate: () => this.checkForDialogsPlaceholder(true),
      retrigger: (check) => onSnapshotGone(check)
    });
  }

  private guessLoadCount() {
    // Make sure we have some scroll even when the screen is very huge
    return Math.max(windowSize.height / 64 * 1.25 | 0, DIALOG_LOAD_COUNT);
  }

  /**
   * The app's first page is as long as the screen and no longer: every row of it is built before any is shown, and
   * the rows under the screen come right after it, by the next page the list asks for as it is laid out
   */
  private guessFirstPageCount() {
    return Math.min(Math.ceil(windowSize.height / this.sortedList.itemSize) + 1, this.guessLoadCount());
  }

  /**
   * @param managers the account session's the page is asked for in, read before its first wait (`loadPageInFlight`)
   * @param forceLocal only what the worker keeps, with no round trip to the server - however short it is
   */
  protected dialogsFetcher(
    managers: ReadingManagers,
    offsetIndex: number,
    limit: number,
    forceLocal?: boolean
  ): Promise<{dialogs: PossibleDialog[], count: number, isEnd: boolean}> {
    return managers.dialogsStorage.getDialogs({
      offsetIndex,
      limit,
      filterId: this.getFilterId(),
      skipMigrated: this.skipMigrated,
      forceLocal
    });
  }

  protected async loadDialogsInner(args: LoadDialogsInnerArgs): Promise<SequentialCursorFetcherResult<number>> {
    const isFirstLoad = this.appDialogsManager.isFirstDialogsLoad && !args.offsetIndex;
    if(isFirstLoad) {
      this.appDialogsManager.isFirstDialogsLoad = false;
    }

    // * the app's first page comes from what the worker keeps, mostly before a skeleton would be seen - which would
    // * only blink over the rows: it is brought in when the page takes its time
    // * a page called off meanwhile (the list cleared, the account switched) brings none
    // * the skeleton is asked for once the page is late, and again if the snapshot over the list went meanwhile
    // * without the list taking its place (lib/bootSnapshot): it is not left blank while the page is on its way
    if(!isFirstLoad) {
      this.checkForDialogsPlaceholder();
    }

    const loading = this.loadPage(args, isFirstLoad);
    if(isFirstLoad) {
      this.placeholderWhenLate({
        loading,
        isValid: args.canFinish,
        retrigger: (check) => onSnapshotGone((reason) => reason !== 'handoff' && check())
      });
    }

    return loading;
  }

  /**
   * Brings the skeleton in once `loading` is late (`whenLate`)
   * @param prepare run right before the skeleton is asked for
   */
  public placeholderWhenLate({prepare, ...options}: Omit<Parameters<typeof whenLate>[0], 'onLate'> & {
    prepare?: () => void
  }) {
    return whenLate({
      ...options,
      onLate: () => {
        prepare?.();
        this.checkForDialogsPlaceholder();
      }
    });
  }

  /**
   * @param shouldRefetch the app's first page: getDialogs might return `count: null` then, which is not good for
   * this infinite loading implementation, that's why it is fetched again after 0.5 seconds, to get the latest total
   * count of dialogs and render the whole list
   */
  private async loadPage(
    {offsetIndex, removePlaceholder = true, canFinish}: LoadDialogsInnerArgs,
    shouldRefetch: boolean
  ): Promise<SequentialCursorFetcherResult<number>> {
    /**
     * The first page is shown from what the worker keeps, with no round trip to the server - a short one too, which
     * the next page then fills from the server. Only when the worker has none of it yet, and does not know the list to
     * be empty, is the server waited for
     */
    // * the page is read at a place of its own in the events' count: an event, or a page, counted after it is newer
    // * than its copy
    const flight = {since: this.nextEventSeq()};
    (this.pagesInFlight ??= new Set()).add(flight);
    try {
      return await this.loadPageInFlight({offsetIndex, removePlaceholder, canFinish}, shouldRefetch, flight);
    } finally {
      this.endPageFlight(flight);
    }
  }

  private async loadPageInFlight(
    {offsetIndex, removePlaceholder, canFinish}: LoadDialogsInnerArgs,
    shouldRefetch: boolean,
    flight: {since: number}
  ): Promise<SequentialCursorFetcherResult<number>> {
    // * the account the page is asked for in: a switch meanwhile sends nothing more for it and drops what comes back
    const managers = bindManagersToSession(this.managers);
    const limit = shouldRefetch ? this.guessFirstPageCount() : this.guessLoadCount();
    const fetchPage = async(forceLocal?: boolean) => {
      const result = await this.dialogsFetcher(managers, offsetIndex, limit, forceLocal);
      // * a page called off meanwhile (the list cleared, the account switched) asks for nothing more
      if(!canFinish()) {
        throw new Error();
      }

      return result;
    };

    let result = await fetchPage(shouldRefetch);
    if(shouldRefetch && !result.dialogs.length && !result.isEnd) {
      flight.since = this.nextEventSeq();
      result = await fetchPage();
    }

    if(shouldRefetch) {
      const id = this.refetchTimeout = self.setTimeout(async() => {
        try {
          const {totalCount} = await this.loadDialogsInner({
            canFinish: () => id === this.refetchTimeout
          });
          this.cursorFetcher.setFetchedItemsCount(totalCount);
        } catch{}
      }, 500);
    }

    const newOffsetIndex = result.dialogs.reduce((prev, curr) => {
      const index = getDialogIndex(curr, this.indexKey);
      return index < prev ? index : prev;
    }, offsetIndex || Infinity);

    // * a row the list holds already is not built again (the refetch of the first page brings them all again): the
    // * commit paints it in place if the page has it newer
    const built = new Map<DialogKey, DeferredItem>();
    await Promise.all(result.dialogs.map(async(dialog) => {
      const key = this.getDialogKey(dialog as T);
      if(!this.sortedList.getDialogElement(key)) {
        built.set(key, await this.sortedList.createItemForKey(key, dialog));
      }
    }));

    // * the count of the data each built row is painted with, where newer than the page's (`commitPage`)
    const paintedSeqs = new Map<DialogKey, number>();
    if(canFinish()) {
      await this.paintBuiltRows(built, paintedSeqs, flight.since);
    }

    if(!canFinish()) {
      // * the page is not wanted any more (the list was cleared or shrank meanwhile): the rows built for it go with it
      this.sortedList.discardItems([...built.values()]);
      throw new Error();
    }

    const reachedTheEnd = !!result.isEnd;
    const endChanged = reachedTheEnd !== this.hasReachedTheEnd;
    this.hasReachedTheEnd = reachedTheEnd;
    this.commitPage(result.dialogs, built, paintedSeqs, flight.since, result.count || 0);
    // * what is shown under a list known to be short (the contacts) waits for its end, which a page bringing no new row
    // * tells too
    if(endChanged) {
      this.sortedList.onListLengthChange?.();
    }
    // * the snapshot of the list painted at the start goes once the rows of the list on the screen are (lib/bootSnapshot):
    // * of the folder the start shows - a request of another one, called off as that one opens, has none
    if(this.appDialogsManager.xd === (this as AutonomousDialogListBase)) onChatListFirstPage(this.sortedList.itemsLength());

    // * the rest of a page - under the screen, or what the worker did not have of the first one - comes next
    if(shouldRefetch && !result.isEnd) {
      this.cursorFetcher.fetchUntil(this.guessLoadCount());
    }

    if(removePlaceholder) this.detachPlaceholder();

    return {
      cursor: newOffsetIndex === Infinity ? undefined : newOffsetIndex,
      count: result.dialogs.length,
      totalCount: this.sortedList.itemsLength() // Note that at some point we might add duplicates
    };
  }

  public async setTyping(dialog: T) {
    const key = this.getDialogKey(dialog);
    const dom = this.getDialogDom(key);
    if(!dom) {
      return;
    }

    const needsLastMessage = await setDialogTyping({
      dom,
      peerId: dialog.peerId,
      threadId: isForumTopic(dialog) ? dialog.id : undefined,
      animate: true
    });

    if(needsLastMessage) {
      this.unsetTyping(dialog);
    }
  }

  public unsetTyping(dialog: T) {
    const key = this.getDialogKey(dialog);
    const dialogElement = this.getDialogElement(key);
    if(!dialogElement) {
      return;
    }

    // * the last message takes the activity's place, and its `user-typing` (`setDialogSubtitle`).
    // * The flag goes first, so a dialog update that cuts this render short renders the subtitle
    // * itself instead of leaving the row on an activity that is over
    dialogElement.dom.showsActivity = false;
    this.appDialogsManager.setLastMessageN({
      dialog,
      lastMessage: null,
      dialogElement,
      setUnread: null
    });
  }

  public getDialogDom(key: DialogKey) {
    const element = this.getDialogElement(key);
    return element?.dom;
  }

  public getDialogElement(key: DialogKey) {
    const element = this.sortedList.getDialogElement(key);
    return element;
  }

  public getListElement(key: DialogKey) {
    return this.getDialogElement(key)?.dom.listEl;
  }

  public bindScrollable() {
    this.scrollable.onScrolledBottom = throttle(() => {
      this.onScrolledBottom();
    }, 200, false);
  }

  public clear() {
    this.sortedList.clear();
    this.rowSeqs?.clear();
    this.rowsBeingAdded?.clear();
    // * a page still on its way is called off (`loadDialogsDeferred`): what was kept for it goes
    this.clearPendingEvents();
    this.changeSeqs?.clear();
    this.pagesInFlight = undefined;
    this.pageFetched = false;
    this.placeholder?.remove();
    this.loadDialogsDeferred?.reject();
    this.loadDialogsDeferred = undefined;
    this.cursorFetcher.reset();
    this.hasReachedTheEnd = false;
    self.clearTimeout(this.refetchTimeout);
    this.refetchTimeout = undefined;
  }

  /** This list is the one on the screen now: the snapshot painted at the start waits for its page, unless it has one */
  public onScreen() {
    onChatListSwitch(this.pageFetched ? this.sortedList.itemsLength() : undefined);
  }

  public reset() {
    this.loadDialogsRenderPromise = undefined;
    this.loadDialogsPromise = undefined;
  }

  /**
   * Builds the list again, and returns the loading of its first page - asked for at once, so the
   * one going on when this returns
   */
  public fullReset() {
    this.reset();
    this.clear();
    this.onChatsScroll();
    return this.loadDialogsDeferred;
  }

  /**
   * Lets the pinned block of this list be reordered by dragging one of its rows, like every other
   * client - the list answers for what the reorder needs to know (`attachPinnedDialogsReorder`).
   * `canReorder` is for a list that can be reordered only while a mode is on.
   */
  public attachPinnedReorder(canReorder?: () => boolean) {
    return attachPinnedDialogsReorder({
      list: this.sortedList.list,
      scrollable: this.scrollable,
      middleware: this.middlewareHelper.get(),
      sortedList: this.sortedList,
      managers: this.managers,
      getFilterId: () => this.getFilterId(),
      getDialogKey: (element) => this.getDialogKeyFromElement(element),
      canReorder
    });
  }

  public destroy() {
    this.placeholderHold = undefined;
    this.clear();
    this.scrollable.destroy();
    this.listenerSetter.removeAll();
    this.middlewareHelper.destroy();
    this.sortedList?.destroy();
  }
}
