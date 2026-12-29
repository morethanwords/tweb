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
import setDialogTime from '@components/setDialogTime';
import onDayChange from '@helpers/onDayChange';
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

/** Returns whether the row is left showing an activity that can no longer be rendered: the caller has to put the last message back */
// Apply this when building a row too, because a peer already typing will not send it a fresh event.
export async function setDialogTyping({dom, peerId, threadId, animate}: {
  dom: DialogDom,
  peerId: PeerId,
  threadId?: number,
  animate?: boolean
}) {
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
      dom.showsActivity = true;
    }

    return false;
  }

  return !!oldTypingElement;
}

type DialogKey = any;
type DeferredItem = DeferredSortedVirtualListItem<SortedDialogListItem>;
export type RowsChangeApply = (key: DialogKey, dialogElement: DialogElement) => void;
export type RowsChangeName = 'active' | 'folderTags' | 'folderUnread' | 'mute' | 'user' | 'call' | 'streamed' | 'autoDelete';
type RowsChange = {seq: number, name: RowsChangeName, key?: DialogKey, apply: RowsChangeApply};

/** Changes a painting with a dialog (`paintRow`) paints anew: one kept from before such a painting is not applied over it */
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

function dropKeptUntil<K>(kept: Map<K, {seq: number}> | undefined, since: number) {
  kept && mapDeleteWhere(kept, (key) => kept.get(key)!.seq <= since);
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
  protected indexKey: ReturnType<typeof getDialogIndexKey>;
  protected sliceTimeout: number;
  protected managers: ReadingManagers;
  protected appDialogsManager: AppDialogsManager;
  protected listenerSetter: ListenerSetter;
  protected middlewareHelper: MiddlewareHelper;
  protected loadDialogsPromise: Promise<{cached: boolean, renderPromise: AutonomousDialogList['loadDialogsRenderPromise']}> | undefined;
  protected loadDialogsRenderPromise: Promise<void> | undefined;
  protected placeholder: DialogsPlaceholder | undefined;
  protected log: ReturnType<typeof logger>;
  protected placeholderOptions: ConstructorParameters<typeof DialogsPlaceholder>[0];
  private placeholderHold: Promise<void> | undefined;

  /** Every event that brings or takes a dialog, and every page request, is counted (`eventSeq`); a row shows the data of the count that painted it last (`rowSeqs`), and the newer wins. Kept lazily - a list is also made without its constructor (the tests) */
  private eventSeq: number;
  private rowSeqs: Map<DialogKey, number>;
  private pendingEvents: Map<DialogKey, {seq: number, dialog?: T}>;
  private pagesInFlight: Set<{since: number}> | undefined;
  private rowsBeingAdded: Map<DialogKey, number>;
  private pendingChanges: Map<string, RowsChange>;
  private changeSeqs: Map<string, {all?: number, rows: Map<DialogKey, number>}>;
  private changesAwaitingPaint: number;
  private paintedDialogs: WeakMap<object, PossibleDialog>;
  protected pageFetched: boolean;

  protected cursorFetcher = new SequentialCursorFetcher<number | undefined>((cursor) => this.loadDialogs(cursor));
  protected hasReachedTheEnd = false;

  protected skipMigrated = true;

  private refetchTimeout: number | undefined;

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
    this.middlewareHelper.onDestroy(onDayChange(() => {
      this.sortedList?.getAllDialogElementsMap().forEach(({dom}) => {
        dom.lastTimeDate !== undefined && setDialogTime(dom, dom.lastTimeDate);
      });
    }));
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

  public dropDialog(key: DialogKey) {
    this.noteEvent(key);
    this.deleteDialogByKey(key);
  }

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

  protected applyDialogUpdate(dialog: T, seq: number) {
    const key = this.getDialogKey(dialog);
    if(this.addOrDeleteDialogIfNeeded(dialog, key, seq)) {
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

  private noteEvent(key: DialogKey, dialog?: T) {
    const seq = this.nextEventSeq();
    this.rowsBeingAdded?.delete(key);
    if(this.pagesInFlight?.size) {
      (this.pendingEvents ??= new Map()).set(key, {seq, dialog});
    }

    return seq;
  }

  protected markRowUpdated(key: DialogKey) {
    this.getRowSeqs().set(key, this.nextEventSeq());
  }

  private nextEventSeq() {
    return this.eventSeq = (this.eventSeq || 0) + 1;
  }

  private getRowSeqs() {
    return this.rowSeqs ??= new Map();
  }

  /** Keeps a change of rows' look for rows a page on its way builds or paints with older data; `apply` runs on them after it (`commitPage`). `name`: a later change of the same name and key replaces it */
  public noteRowsChange(name: RowsChangeName, apply: RowsChangeApply, key?: DialogKey) {
    const seq = this.nextEventSeq();
    const inFlight = !!this.pagesInFlight?.size;
    if(key === undefined) {
      this.getChangeSeqs(name).all = seq;
    } else if(inFlight || this.changesAwaitingPaint || this.sortedList.has(key)) {
      this.getChangeSeqs(name).rows.set(key, seq);
    }

    if(inFlight) {
      const changes = this.pendingChanges ??= new Map();
      const id = key === undefined ? name : `${name}\u0000${key}`;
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

  private isLatestChange(change: RowsChange, key: DialogKey) {
    const seqs = this.changeSeqs?.get(change.name);
    const paintedSeq = REPAINTED_CHANGES[change.name] ? this.rowSeqs?.get(key) ?? 0 : 0;
    return Math.max(seqs?.all ?? 0, seqs?.rows.get(key) ?? 0, paintedSeq) <= change.seq;
  }

  public changeRows(name: RowsChangeName, apply: RowsChangeApply, key?: DialogKey) {
    this.noteRowsChange(name, apply, key);
    if(key !== undefined) {
      const dialogElement = this.getDialogElement(key);
      dialogElement && apply(key, dialogElement);
      return;
    }

    this.sortedList.getAllDialogElementsMap().forEach((dialogElement, key) => apply(key, dialogElement));
  }

  /** The changes of the events after `seq`; `painted`: they go over it once it is done; `builtSeq`: the count of the data the row was built from, when painted with newer */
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

  public paintUnreadFrom(lookup: Promise<PossibleDialog | undefined>, dialogElement: DialogElement) {
    lookup.then((dialog) => {
      if(dialog) this.appDialogsManager.setUnreadMessagesN({dialog, dialogElement});
    }, noop);
  }

  protected paintRowState(dialogElement: DialogElement, dialog: PossibleDialog) {}

  protected onFirstPageCommitted() {}

  private getPaintedDialogs() {
    return this.paintedDialogs ??= new WeakMap();
  }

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

  /** A row never goes into the list showing the preview the event replaced: paints built rows with what events brought after the page was read, and waits for it */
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

  // Overrides must match the page fetcher's membership rules so a live update cannot discard a valid page row.
  protected isDialogOfList(dialog: T) {
    return true;
  }

  /** The one place a page's dialogs meet the events': each dialog takes the newest data the list knows - the page's, read at `since`, unless an event brought or took away the dialog after that */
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
      const dialog: PossibleDialog | undefined = fresher ? fresher.dialog : pageDialog;
      const seq = fresher ? fresher.seq : since;
      handledKeys.add(key);

      if(this.sortedList.has(key)) {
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

      if(!dialog || (fresher && (!fresher.dialog || !this.isDialogOfList(fresher.dialog)))) {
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

        const nextIndex = getDialogIndex(dialog, this.indexKey);
        if(nextIndex !== undefined) item.index = nextIndex;
      }

      // * the page's row goes in with the newest data: one an event is building for the key meanwhile does not
      this.rowsBeingAdded?.delete(key);
      if(item.value.type !== 'dialog') {
        rowSeqs.set(key, seq);
      } else if(seq > (paintedSeqs.get(key) ?? since)) {
        this.paintRow(key, item.value.value, dialog, seq, since);
      } else {
        rowSeqs.set(key, seq);
        this.getPaintedDialogs().set(item.value.value, dialog);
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

  private pruneChangeSeqs() {
    if(this.changesAwaitingPaint) {
      return;
    }

    this.changeSeqs?.forEach(({rows}) => mapDeleteWhere(rows, (key) => !this.sortedList.has(key)));
  }

  protected canUpdateDialog(dialog: T) {
    if(!this.pageFetched || !this.isDialogOfList(dialog)) {
      return false;
    }

    const sortedItems = this.sortedList.getSortedItems();
    const last = sortedItems[sortedItems.length - 1];

    const bottomIndex = last?.index;
    const dialogIndex = getDialogIndex(dialog, this.indexKey);

    return !last || (dialogIndex !== undefined && dialogIndex >= bottomIndex) || this.hasReachedTheEnd;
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
      container: this.sortedList.list.parentElement!,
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

  private loadDialogsDeferred: CancellablePromise<SequentialCursorFetcherResult<number | undefined>> | undefined;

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

    return deferred;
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

  public getDialogFromElement(element: HTMLElement): Promise<T | undefined> {
    throw NOT_IMPLEMENTED_ERROR;
  }

  protected getFilterId(): number {
    throw NOT_IMPLEMENTED_ERROR;
  }

  public checkForDialogsPlaceholder(overRows?: boolean) {
    // * nor over the list the last session left, painted at the start (lib/bootSnapshot)
    if(this.placeholder || (this.loadedDialogsAtLeastOnce && !overRows) || isBootSnapshotShown()) return;

    this.placeholder = this.createPlaceholder();
  }

  protected detachPlaceholder() {
    if(!this.placeholderHold) {
      this.placeholder?.detach(this.sortedList?.itemsLength() || 0);
    }
  }

  /** The list is held unseen until `shown` settles: once that is late the skeleton stands in its place (again if the snapshot over it went). The hold outlives `clear`, not the list */
  public placeholderUntilShown(shown: Promise<unknown>, isValid: () => boolean) {
    const hold = this.placeholderHold = shown.then(noop, noop).then(() => {
      if(this.placeholderHold !== hold) return;
      this.placeholderHold = undefined;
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

  private guessFirstPageCount() {
    return Math.min(Math.ceil(windowSize.height / this.sortedList.itemSize) + 1, this.guessLoadCount());
  }

  protected dialogsFetcher(
    managers: ReadingManagers,
    offsetIndex: number | undefined,
    limit: number,
    forceLocal?: boolean
  ): Promise<{dialogs: PossibleDialog[], count: number | null, isEnd: boolean}> {
    return managers.dialogsStorage.getDialogs({
      offsetIndex,
      limit,
      filterId: this.getFilterId(),
      skipMigrated: this.skipMigrated,
      forceLocal
    });
  }

  protected async loadDialogsInner(args: LoadDialogsInnerArgs): Promise<SequentialCursorFetcherResult<number | undefined>> {
    // * a chat's topics, open beside the app's list as all the chats are read anew, are not to take its first load
    const isFirstLoad = this.appDialogsManager.isFirstDialogsLoad && !args.offsetIndex && this.sortedList.isMainList;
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
  ): Promise<SequentialCursorFetcherResult<number | undefined>> {
    /** The first page is shown from what the worker keeps, with no round trip - a short one too; the server is awaited only when the worker has none of it and does not know the list to be empty */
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
  ): Promise<SequentialCursorFetcherResult<number | undefined>> {
    const managers = bindManagersToSession(this.managers);
    const limit = shouldRefetch ? this.guessFirstPageCount() : this.guessLoadCount();
    const fetchPage = async(forceLocal?: boolean) => {
      const result = await this.dialogsFetcher(managers, offsetIndex, limit, forceLocal);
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
          if(totalCount !== undefined) {
            this.cursorFetcher.setFetchedItemsCount(totalCount);
          }
        } catch{}
      }, 500);
    }

    const newOffsetIndex = result.dialogs.reduce((prev, curr) => {
      const index = getDialogIndex(curr, this.indexKey);
      return index !== undefined && index < prev ? index : prev;
    }, offsetIndex || Infinity);

    const built = new Map<DialogKey, DeferredItem>();
    await Promise.all(result.dialogs.map(async(dialog) => {
      const key = this.getDialogKey(dialog as T);
      if(!this.sortedList.getDialogElement(key)) {
        const item = await this.sortedList.createItemForKey(key, dialog);
        built.set(key, {...item, index: item.index ?? 0});
      }
    }));

    const paintedSeqs = new Map<DialogKey, number>();
    if(canFinish()) {
      await this.paintBuiltRows(built, paintedSeqs, flight.since);
    }

    if(!canFinish()) {
      this.sortedList.discardItems([...built.values()]);
      throw new Error();
    }

    const reachedTheEnd = !!result.isEnd;
    const endChanged = reachedTheEnd !== this.hasReachedTheEnd;
    this.hasReachedTheEnd = reachedTheEnd;
    this.commitPage(result.dialogs, built, paintedSeqs, flight.since, result.count || 0);
    if(endChanged) {
      this.sortedList.onListLengthChange?.();
    }
    // * the snapshot of the list painted at the start goes once the rows of the list on the screen are (lib/bootSnapshot):
    // * of the folder the start shows - a request of another one, called off as that one opens, has none
    if(this.appDialogsManager.xd === (this as AutonomousDialogListBase)) onChatListFirstPage(this.sortedList.itemsLength());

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
    if(!dom || dialog.peerId === undefined) {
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

  public onScreen() {
    onChatListSwitch(this.pageFetched ? this.sortedList.itemsLength() : undefined);
  }

  public reset() {
    this.loadDialogsRenderPromise = undefined;
    this.loadDialogsPromise = undefined;
  }

  public fullReset() {
    this.reset();
    this.clear();
    this.onChatsScroll();
    return this.loadDialogsDeferred;
  }

  public attachPinnedReorder(canReorder?: () => boolean, isAllowed?: () => boolean) {
    return attachPinnedDialogsReorder({
      list: this.sortedList.list,
      scrollable: this.scrollable,
      middleware: this.middlewareHelper.get(),
      sortedList: this.sortedList,
      managers: this.managers,
      getFilterId: () => this.getFilterId(),
      getDialogKey: (element) => this.getDialogKeyFromElement(element),
      canReorder,
      isAllowed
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
