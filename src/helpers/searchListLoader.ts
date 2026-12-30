import type {MediaSearchContext} from '@components/appMediaPlaybackController';
import type {Message} from '@layer';
import type {MessagesStorageKey, MyMessage, RequestHistoryOptions} from '@appManagers/appMessagesManager';
import {ReadingManagers} from '@lib/managers';
import isMessageRestricted, {isMessageSensitive} from '@appManagers/utils/messages/isMessageRestricted';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import forEachReverse from '@helpers/array/forEachReverse';
import filterChatPhotosMessages from '@helpers/filterChatPhotosMessages';
import ListLoader, {ListLoaderOptions} from '@helpers/listLoader';
import getSearchType from '@appManagers/utils/messages/getSearchType';
import isMessageInThread from '@appManagers/utils/messages/isMessageInThread';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

const POSITIONED_FILTERS: Set<MediaSearchContext['inputFilter']['_']> = new Set([
  'inputMessagesFilterPhotoVideo',
  'inputMessagesFilterPhotos',
  'inputMessagesFilterVideo'
]);
const GIVEN_RANGE_PAGE = 100;
const GIVEN_RANGE_PAGES = 20;

function isPromise<T>(value: T | Promise<T>): value is Promise<T> {
  return value instanceof Promise;
}

export default class SearchListLoader<Item extends {mid: number, peerId: PeerId}> extends ListLoader<Item, Message.message> {
  public searchContext: MediaSearchContext | undefined;
  public onEmptied: (() => void) | undefined;

  private otherSideLoader: SearchListLoader<Item> | undefined;
  private managers: ReadingManagers;
  private searchMids: Set<number> = new Set();
  private givenMids: number[] = [];
  private positionAnchor: {mid: number, position: number, count: number} | undefined;
  private positionAnchorPromise: Promise<void> | undefined;
  private positionGeneration = 0;

  constructor(options: Omit<ListLoaderOptions<Item, Message.message>, 'loadMore'> & {
    onEmptied?: () => void,
    isInner?: boolean,
    managers?: ReadingManagers
  } = {}) {
    super({
      ...options,
      loadMore: async(anchor, older, loadCount) => {
        const searchContext = this.searchContext;
        if(!searchContext) {
          return {count: 0, items: []};
        }

        const managers = bindManagersToSession(this.managers);
        const peerId: PeerId = searchContext.peerId || anchor?.peerId || 0;
        const anchorMid = anchor?.mid;
        // * A search inside one peer is read back out of the storage's slices, and a window lying
        // * wholly above an id the storage does not hold cannot be cut out of it again once the request
        // * has filled it: every newer result is dropped and the loader marks itself as having read
        // * everything. So the newer side reads from the anchor itself, which the storage does hold,
        // * and the anchor - with whatever older came along when there was not enough newer to fill the
        // * window - is dropped from the results below.
        const fromAnchor = !older &&
          anchorMid !== undefined &&
          !(searchContext as RequestHistoryOptions).isCacheableSearch &&
          getSearchType({...searchContext, peerId}) === 'cached';
        // * the window read from the anchor holds the anchor itself, which is dropped below: one place
        // * more is asked for, or a full page of newer results comes back one short and the loader
        // * latches "read everything" with more of them still there
        const backLimit = older ? 0 : loadCount + (fromAnchor ? 1 : 0);
        let offsetId = anchorMid ?? searchContext.maxId;

        if(!older && !fromAnchor && offsetId !== undefined) offsetId = await managers.appMessagesIdsManager.incrementMessageId(offsetId, 1);

        return managers.appMessagesManager.getHistory({
          ...searchContext,
          peerId,
          offsetId,
          offsetPeerId: !peerId ? anchor?.peerId : undefined,
          limit: backLimit ? (fromAnchor ? 1 : 0) : loadCount,
          backLimit
        }).then((value) => {
          const messages: (MyMessage | undefined)[] = value.messages ||
            value.history.map((mid) => apiManagerProxy.getMessageByPeer(peerId, mid));

          if(searchContext.peerId) {
            messages.forEach((message) => message?.mid !== undefined && this.searchMids.add(message.mid));
          }

          if(searchContext.inputFilter._ === 'inputMessagesFilterChatPhotos') {
            value.messages = messages as MyMessage[];
            filterChatPhotosMessages(value);
          }

          if(value.nextRate) {
            searchContext.nextRate = value.nextRate;
          }

          const items = fromAnchor && anchorMid !== undefined ?
            messages.filter((message) => !message || (message.mid !== undefined && message.mid > anchorMid)) :
            messages;

          return {count: value.count, items};
        });
      },
      processItem: async(message) => {
        if(message.mid === undefined) {
          return;
        }

        const filtered = await this.filterMids([message.mid]);
        if(!filtered.length) {
          return;
        }

        return options.processItem?.(message);
      }
    });

    this.managers ??= rootScope.managers;
    rootScope.addEventListener('history_delete', this.onHistoryDelete);
    rootScope.addEventListener('history_multiappend', this.onHistoryMultiappend);
    rootScope.addEventListener('message_sent', this.onMessageSent);

    if(!options.isInner) {
      this.otherSideLoader = new SearchListLoader({
        ...options,
        isInner: true
      });
    }
  }

  protected async filterMids(mids: number[]) {
    const searchContext = this.searchContext;
    if(!searchContext) {
      return [];
    }

    const storageKey: MessagesStorageKey = `${searchContext.peerId}_${searchContext.isScheduled ? 'scheduled' : 'history'}`;
    let filtered = (await this.managers.appMessagesManager.filterMessagesByInputFilterFromStorage(searchContext.inputFilter._, mids, storageKey, mids.length)) as Message.message[];
    if(this.searchContext !== searchContext) {
      return [];
    }
    filtered = filtered.filter((message) => !isMessageRestricted(message));
    if(searchContext.skipSensitive) {
      filtered = filtered.filter((message) => !isMessageSensitive(message));
    }
    return filtered;
  }

  protected onHistoryDelete = ({peerId, msgs}: BroadcastEvents['history_delete']) => {
    if(peerId === this.searchContext?.peerId) {
      msgs.forEach((mid) => this.searchMids.delete(mid));
      this.resetPositions();
    }

    const shouldBeDeleted = (item: Item) => item.peerId === peerId && msgs.has(item.mid);
    const filter = (item: Item, idx?: number, arr?: Item[]) => {
      if(idx !== undefined && arr && shouldBeDeleted(item)) {
        arr.splice(idx, 1);
      }
    };

    const length = this.previous.length + this.next.length;
    forEachReverse(this.previous, filter);
    forEachReverse(this.next, filter);

    if(this.current && shouldBeDeleted(this.current)) {
      this.current = undefined;
      if(this.onEmptied) {
        this.onEmptied();
      }
    } else if(this.previous.length + this.next.length !== length) {
      this.onLoadedMore?.();
    }
  };

  protected onHistoryMultiappend = async(message: Message.message | Message.messageService) => {
    const {searchContext} = this;
    if(!searchContext || searchContext.folderId !== undefined || searchContext.useSearch === false) {
      return;
    }

    // * the viewer opened on the newest item asks for nothing newer, so its list is never read up to the end
    if((!this.loadedAllUp && !(this.current && this.isNewest(this.current))) || this.loadPromiseUp) {
      return;
    }

    const {peerId, threadId, monoforumThreadId} = searchContext;
    if(message.mid === undefined || !isMessageInThread(message, {
      peerId,
      threadId,
      monoforumThreadId,
      isForum: apiManagerProxy.isForum(peerId),
      isBotforum: apiManagerProxy.isBotforum(peerId)
    })) {
      return;
    }

    const filtered = await this.filterMids([message.mid]);
    if(this.searchContext !== searchContext) return;
    const results: (Item | undefined)[] = [];
    await Promise.all(filtered.map((message, idx) => {
      const processed = this.processItem?.(message);
      if(!processed) {
        return;
      }

      if(isPromise(processed)) {
        return processed.then((item) => {
          if(item) {
            results[idx] = item;
          }
        });
      }

      results[idx] = processed;
    }));
    const targets = results.filter((item): item is Item => !!item);
    if(this.searchContext !== searchContext) return;
    if(!targets.length) {
      return;
    }

    const allTargets = this.previous.concat(this.next, this.current ? [this.current] : []);
    if(allTargets.some((item) => item?.mid === message.mid)) {
      return;
    }

    if(!this.current) {
      this.previous.push(...targets);
    } else if(this.reverse) {
      this.next.push(...targets);
    } else {
      this.previous.unshift(...targets);
    }

    filtered.forEach(({mid}) => mid !== undefined && this.searchMids.add(mid));
    this.resetPositions();
    this.onLoadedMore?.();
  };

  protected onMessageSent = ({message}: {message: MyMessage}) => {
    this.onHistoryMultiappend(message);
  };

  public setSearchContext(context: MediaSearchContext) {
    this.searchContext = context;

    if(this.searchContext.folderId !== undefined) {
      this.loadedAllUp = true;

      if(this.searchContext.nextRate === undefined) {
        this.loadedAllDown = true;
      }
    }

    if(this.searchContext.inputFilter._ === 'inputMessagesFilterChatPhotos') {
      this.loadedAllUp = true;
    }

    if(this.searchContext.useSearch === false) {
      this.loadedAllDown = this.loadedAllUp = true;
    }

    if(this.otherSideLoader) {
      this.otherSideLoader.setSearchContext(context);
    }
  }

  /**
   * Where `item` stands in the whole search, 1-based in the order the list goes (`previous` first), and
   * how many the search holds: "3 of 15". Counted from the one place asked of the server
   * (`loadPosition`) over the results the search returned - the items of the list and those it left
   * out alike, as the server counts them - so paging asks nothing. Undefined until that place is known,
   * and for an item that is not a result of the search.
   */
  public getPosition(item: Item): {position: number, count: number} | undefined {
    const anchor = this.positionAnchor;
    if(!anchor || !this.searchMids.has(item.mid)) {
      return;
    }

    if(item.mid === anchor.mid) {
      return {position: anchor.position, count: anchor.count};
    }

    const low = Math.min(item.mid, anchor.mid), high = Math.max(item.mid, anchor.mid);
    let distance = 1;
    this.searchMids.forEach((mid) => {
      if(mid > low && mid < high) ++distance;
    });

    return {
      position: anchor.position + ((item.mid > anchor.mid) === this.reverse ? distance : -distance),
      count: anchor.count
    };
  }

  /** False also while the place of `item` is not known (`getPosition`). */
  public isNewest(item: Item) {
    const position = this.getPosition(item);
    return !!position && position.position === (this.reverse ? position.count : 1);
  }

  /**
   * The place of `item` (`getPosition`), asking the server for it once: for the first item it is asked
   * about. Only for a chat's photos and videos, where the viewer shows nearly every result.
   */
  public loadPosition(item: Item): Promise<{position: number, count: number} | undefined> {
    const {searchContext} = this;
    if(
      !searchContext?.peerId ||
      searchContext.useSearch === false ||
      searchContext.isScheduled ||
      !POSITIONED_FILTERS.has(searchContext.inputFilter._)
    ) {
      return Promise.resolve(undefined);
    }

    this.positionAnchorPromise ??= this.loadPositionAnchor(item);
    return this.positionAnchorPromise.then(() => this.getPosition(item));
  }

  private async loadPositionAnchor(item: Item) {
    const {searchContext, reverse} = this;
    if(!searchContext) {
      return;
    }
    const generation = this.positionGeneration;
    const [result, rangeRead] = await Promise.all([
      // The server reports offset_id_offset as a 1-based position from newest when the page starts at the anchor itself.
      this.managers.appMessagesManager.getHistory({
        ...searchContext,
        offsetId: item.mid,
        limit: 1,
        backLimit: 1,
        needRealOffsetIdOffset: true
      }).catch((): undefined => undefined),
      this.readGivenRange(item).catch((): undefined => undefined)
    ]);

    if(generation !== this.positionGeneration || this.searchContext !== searchContext) {
      return;
    }

    const {count, offsetIdOffset} = result || {};
    if(!rangeRead || result?.history[0] !== item.mid || !count || !offsetIdOffset) {
      // * opened on what is no result of the search (a GIF among an album's photos): the next item may
      // * give the places. A request that failed is not repeated
      if(result && result.history[0] !== item.mid) {
        this.positionAnchorPromise = undefined;
      }

      return;
    }

    this.searchMids.add(item.mid);
    this.positionAnchor = {
      mid: item.mid,
      position: reverse ? count - offsetIdOffset + 1 : offsetIdOffset,
      count
    };
  }

  // The opening targets come from the chat and may skip search results, so read the whole span before computing positions.
  private async readGivenRange(item: Item) {
    const searchContext = this.searchContext;
    if(!searchContext) {
      return false;
    }
    const managers = bindManagersToSession(this.managers);
    const mids = this.givenMids.concat(item.mid);
    if(mids.length < 2) {
      return true;
    }

    const oldest = Math.min(...mids);
    let offsetId = await managers.appMessagesIdsManager.incrementMessageId(Math.max(...mids), 1);
    for(let pages = 0; pages < GIVEN_RANGE_PAGES; ++pages) {
      if(this.searchContext !== searchContext) {
        return false;
      }

      const page = await managers.appMessagesManager.getHistory({
        ...searchContext,
        offsetId,
        limit: GIVEN_RANGE_PAGE
      });
      if(this.searchContext !== searchContext) {
        return false;
      }

      const history = page.history as number[];
      history.forEach((mid) => this.searchMids.add(mid));
      const last = history[history.length - 1];
      if(history.length < GIVEN_RANGE_PAGE || last <= oldest) {
        return true;
      }

      offsetId = last;
    }

    return false;
  }

  private resetPositions() {
    ++this.positionGeneration;
    this.positionAnchor = this.positionAnchorPromise = undefined;
  }

  public setTargets(previous: Item[], next: Item[], reverse: boolean) {
    super.setTargets(previous, next, reverse);
    this.givenMids = previous.concat(next).map(({mid}) => mid);
  }

  public reset() {
    super.reset();
    this.searchContext = undefined;
    this.searchMids.clear();
    this.givenMids = [];
    this.resetPositions();

    if(this.otherSideLoader) {
      this.otherSideLoader.reset();
    }
  }

  public getPrevious(withOtherSide?: boolean) {
    let previous = this.previous;

    if(this.otherSideLoader && withOtherSide) {
      previous = previous.concat(this.otherSideLoader.previous);
    }

    return previous;
  }

  public getNext(withOtherSide?: boolean) {
    let next = this.next;

    if(this.otherSideLoader && withOtherSide) {
      next = next.concat(this.otherSideLoader.next);
    }

    return next;
  }

  public getCurrent() {
    return this.current || this.otherSideLoader?.current;
  }

  private goToOtherEnd(length: number) {
    if(length > 0) return this.go(-this.previous.length);
    else return this.go(this.next.length);
  }

  public goRound(length: number, dispatchJump?: boolean) {
    let ret: ReturnType<SearchListLoader<Item>['goUnsafe']>;

    if(this.otherSideLoader?.current) {
      ret = this.otherSideLoader.goUnsafe(length, dispatchJump);
      if(ret.item) {
        return ret.item;
      }

      length = ret.leftLength;
      if(!(length > 0 ? this.otherSideLoader.next : this.otherSideLoader.previous).length) {
        const loaded = length > 0 ? this.otherSideLoader.loadedAllUp : this.otherSideLoader.loadedAllDown;
        if(!loaded) {
          return;
        }

        if((length > 0 && (this.otherSideLoader.searchContext?.maxId === 1 || this.otherSideLoader.loadedAllDown)) ||
          (length < 0 && (this.otherSideLoader.searchContext?.maxId === 0 || this.otherSideLoader.loadedAllUp))) {
          return this.otherSideLoader.goToOtherEnd(length);
        }

        this.otherSideLoader.unsetCurrent(length > 0);
      }
    }

    ret = this.goUnsafe(length, dispatchJump);
    if(!ret.item) {
      if(this.loadedAllUp && this.loadedAllDown) {
        return this.goToOtherEnd(length);
      } else if(this.otherSideLoader) {
        length = ret.leftLength;
        ret = this.otherSideLoader.goUnsafe(length, dispatchJump);

        if(ret.item) {
          this.unsetCurrent(length > 0);
        }
      }
    }

    return ret?.item;
  }

  public setCurrent(item: Item) {
    this.current = item;
  }

  protected setLoaded(down: boolean, value: boolean) {
    const changed = super.setLoaded(down, value);

    if(changed &&
      this.otherSideLoader &&
      value &&
      this.searchContext &&
      this.searchContext.useSearch !== false) {
      const reverse = this.loadedAllUp;
      this.otherSideLoader.setSearchContext({
        ...this.searchContext,
        maxId: reverse ? 1 : 0
      });

      // these 'reverse' are different, not a mistake here.
      this.otherSideLoader.reverse = this.reverse;
      this.otherSideLoader.setLoaded(reverse, true);
      this.otherSideLoader.load(!reverse);
    }

    return changed;
  }

  public cleanup() {
    this.reset();
    rootScope.removeEventListener('history_delete', this.onHistoryDelete);
    rootScope.removeEventListener('history_multiappend', this.onHistoryMultiappend);
    rootScope.removeEventListener('message_sent', this.onMessageSent);
    this.onEmptied = undefined;

    if(this.otherSideLoader) {
      this.otherSideLoader.cleanup();
      this.otherSideLoader = undefined;
    }
  }
}
