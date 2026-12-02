import type ChatTopbar from '@components/chat/topbar';
import showPinMessagePopup from '@components/popups/unpinMessage';
import PinnedMessageBorder from '@components/chat/pinnedMessageBorder';
import {wrapReplyDivAndCaption} from '@components/chat/replyContainer';
import rootScope from '@lib/rootScope';
import Chat from '@components/chat/chat';
import ListenerSetter from '@helpers/listenerSetter';
import {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import {i18n, I18n} from '@lib/langPack';
import cancelEvent from '@helpers/dom/cancelEvent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import handleScrollSideEvent from '@helpers/dom/handleScrollSideEvent';
import debounce from '@helpers/schedulers/debounce';
import throttle from '@helpers/schedulers/throttle';
import {AppManagers} from '@lib/managers';
import {logger} from '@lib/logger';
import {AnimatedSuper} from '@components/animatedSuper';
import {AnimatedCounter} from '@components/animatedCounter';
import {isMessageSensitive} from '@appManagers/utils/messages/isMessageRestricted';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import ButtonIcon from '@components/buttonIcon';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import {getKeyboardButtonHandler} from '@components/wrappers/keyboardButton';
import getTextWidth from '@helpers/canvas/getTextWidth';
import {FontFullBold} from '@config/font';
import {KeyboardInlineButton, Message} from '@layer';
import TopbarPlate, {createTopbarPlate, TopbarPlateController} from '@components/chat/topbarPlate';
import {createSignal, JSX} from 'solid-js';
import classNames from '@helpers/string/classNames';
import getWebPageActionOnClick from '@components/chat/getWebPageActionOnClick';
import {translatesMessage} from '@components/chat/chatType';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import {setDirection} from '@helpers/dom/setInnerHTML';

/**
 * Top-level body component so solid-refresh can swap it on HMR. All
 * inputs are stable DOM elements / callbacks owned by the factory's
 * closure — the closure (signals, listeners, pin-list state) is
 * preserved across reloads because the factory isn't re-invoked.
 */
function PinnedMessagePlateBody(props: {
  menu: HTMLElement,
  actionContainer: HTMLElement,
  border: JSX.Element,
  mediaContainer: HTMLElement,
  subtitleContainer: HTMLElement,
  counterContainer: HTMLElement,
  onFollow: () => void
}) {
  return (
    <>
      {props.menu}
      <TopbarPlate.Body class="hover-primary-effect" onClick={props.onFollow}>
        {props.border}
        <TopbarPlate.Content>
          {props.mediaContainer}
          <TopbarPlate.Title>
            {i18n('PinnedMessage')}
            {' '}
            {props.counterContainer}
          </TopbarPlate.Title>
          <TopbarPlate.Subtitle>
            {props.subtitleContainer}
          </TopbarPlate.Subtitle>
        </TopbarPlate.Content>
      </TopbarPlate.Body>
      {props.actionContainer}
    </>
  );
}

const LOAD_COUNT = 50;
const LOAD_OFFSET = 5;

export type ChatPinnedMessageController = TopbarPlateController & {
  /** Mutable "user has hidden the plate" flag (matches old `pinnedMessage.hidden`). */
  setUserHidden: (hidden: boolean) => void,
  isUserHidden: () => boolean,
  /** Read-only "currently following a click — ignore scroll" flag. */
  isLocked: () => boolean,

  /** Push the bottom-visible bubble's mid; recomputes which pin to show. */
  testMid: (mid: number, lastScrollDirection?: number) => void,
  setCorrectIndex: (lastScrollDirection?: number) => void,
  setCorrectIndexThrottled: (lastScrollDirection?: number) => void,
  handleFollowingPinnedMessage: () => Promise<void>,
  unsetScrollDownListener: (refreshPosition?: boolean) => void,

  /**
   * Discussion-mode: forces the plate to display a single static message
   * (the thread root) without paging or scroll tracking.
   */
  setStaticMessage: (mid: number) => void,

  /**
   * Currently displayed plate state, or undefined when no pin is shown.
   * Captured on chat exit into `ChatSavedPosition.pinnedMessages` so the
   * next `prepareInitial` can restore the exact same view (mid + index
   * within the pinned list + total count) atomically with bubbles.
   */
  readonly pinnedMessages: {mid: number, index: number, count: number} | undefined,
  /**
   * Populate state and content from a hint (saved plate state or just a
   * mid from `fullPeer.pinned_msg_id`) but keep the plate visually hidden.
   * Pair with `revealPrepared`, called sync from `topbar.finishPeerChange`
   * after `Promise.all(promises)` so plate and bubbles paint together.
   * Returns a promise that resolves once `prepared` flips true.
   */
  prepareInitial: (data: {mid: number, index?: number, count?: number}) => Promise<void>,
  /** Flip the prepared plate visible. No-op if `prepareInitial` was skipped. */
  revealPrepared: () => void,
  /** The chat started or stopped holding back the links and buttons of the pin's sender. */
  refreshActionButton: () => void
};

export default function createChatPinnedMessage(
  topbar: ChatTopbar,
  chat: Chat,
  managers: AppManagers
): ChatPinnedMessageController {
  const log = logger('PM');
  const debug = true;

  // Imperative animation pieces — kept as-is per refactor scope; only refs are
  // threaded through JSX below.
  const animatedSubtitle = new AnimatedSuper();
  const animatedMedia = new AnimatedSuper();
  animatedMedia.container.classList.add('pinned-message-media-container');
  const animatedCounter = new AnimatedCounter({reverse: true});
  const pinnedMessageBorder = new PinnedMessageBorder();
  let wasPinnedIndex = 0;
  let wasPinnedMediaIndex = 0;
  let customButtonMiddleware: MiddlewareHelper | undefined;
  // * the message the action button is for, and whether the chat held its button back (`refreshActionButton`)
  let actionMessage: Message.message | undefined;
  let actionHeldBack = false;
  /**
   * Bumped by every `_setPinnedMessage` run. The function awaits content
   * wrapping, and the debounce can have two runs in flight (first + last), so a
   * slower earlier run must not commit its pin over the newer one.
   */
  let renderSeq = 0;
  /** Pending `is-leaving` action-button removals, cleared on destroy. */
  const leavingButtonTimeouts = new Set<number>();

  // Listeners — top-level for the lifetime of this plate, plus a transient
  // one for the wait-for-bottom-scroll flow.
  const listenerSetter = new ListenerSetter();
  let scrollDownListenerSetter: ListenerSetter | undefined;

  // State (closure vars — were class fields).
  let mids: number[] = [];
  let offsetIndex = 0;
  let count = 0;
  let pinnedIndex = -1;
  let pinnedMid = 0;
  let pinnedMaxMid = 0;
  let loadedTop = false;
  let loadedBottom = false;
  let waitForScrollBottom = false;
  let getCurrentIndexPromise: Promise<any> | undefined;
  let loading = false;
  // * a fetch in flight comes back after the chat is gone - closed, or its account switched away from
  let destroyed = false;
  let userHidden = false;
  let locked = false;
  const isStatic = !chat.isPinnedMessagesNeeded();

  // Captured from inside the plate's render fn — drives `hide` class.
  let plateSetHidden!: (hidden: boolean) => void;
  // True when `prepareInitial` has populated state/content but the visual
  // reveal is deferred until `revealPrepared` is called — so the plate
  // flips visible in the same paint frame as bubbles mount.
  let prepared = false;

  // Reactive flags applied to the plate root via `createTopbarPlate({class})`
  // so we don't mutate `plate.container.classList` from imperative paths.
  const [isMedia, setIsMedia] = createSignal(false);
  const [isMany, setIsMany] = createSignal(false);
  const [hasCustomActionButton, setHasCustomActionButton] = createSignal(false);

  // ────────────────────────────────────────────────────────────────────────
  // DOM bits that live as siblings of the Body inside the plate root.
  // ────────────────────────────────────────────────────────────────────────

  const menu = ButtonMenuToggle({
    buttonOptions: {ariaLabel: 'MultiAccount.More'},
    direction: 'bottom-right',
    buttons: [{
      icon: 'pinlist',
      text: 'PinnedMessages',
      onClick: () => {
        topbar.openPinned(true);
      },
      verify: () => true
    }, {
      icon: 'unpin',
      text: 'UnpinMessage',
      onClick: () => {
        showPinMessagePopup(chat.peerId, pinnedMid, true, undefined, chat.threadId);
      },
      verify: () => managers.appPeersManager.canPinMessage(chat.peerId)
    }, {
      icon: 'eyecross',
      text: 'Popup.Unpin.HideTitle',
      onClick: () => {
        showPinMessagePopup(chat.peerId, 0, true, undefined, chat.threadId);
      },
      verify: async() => !(await managers.appPeersManager.canPinMessage(chat.peerId))
    }],
    listenerSetter,
    icon: 'pin'
  });
  menu.classList.add('pinned-message-menu');

  const btnUnpin = ButtonIcon('close pinned-message-unpin', {ariaLabel: 'UnpinMessage'});
  attachClickEvent(btnUnpin, async(e) => {
    cancelEvent(e);
    const canPin = await managers.appPeersManager.canPinMessage(chat.peerId);
    showPinMessagePopup(
      chat.peerId,
      canPin ? pinnedMid : 0,
      true,
      undefined,
      chat.threadId
    );
  }, {listenerSetter});

  const actionContainer = document.createElement('div');
  actionContainer.classList.add('pinned-message-action');
  actionContainer.append(btnUnpin);

  // ────────────────────────────────────────────────────────────────────────
  // Plate
  // ────────────────────────────────────────────────────────────────────────

  const plate = createTopbarPlate({
    modifier: 'message',
    height: 48,
    initiallyHidden: true,
    class: () => classNames(
      isMedia() && 'is-media',
      isMany() && 'is-many',
      hasCustomActionButton() && 'has-custom-action-button'
    ),
    onVisibilityChange: () => topbar.setFloating(),
    render: ({setHidden}) => {
      plateSetHidden = setHidden;
      return (
        <PinnedMessagePlateBody
          menu={menu}
          actionContainer={actionContainer}
          border={pinnedMessageBorder.render(1, 0)}
          mediaContainer={animatedMedia.container}
          subtitleContainer={animatedSubtitle.container}
          counterContainer={animatedCounter.container}
          onFollow={() => followPinnedMessage(pinnedMid)}
        />
      );
    }
  });

  // ────────────────────────────────────────────────────────────────────────
  // rootScope listeners
  // ────────────────────────────────────────────────────────────────────────

  /**
   * Does a pin update touch the list this plate renders? A thread-scoped update
   * (unpin-all inside a topic) names its topic; a plain pin/unpin update names
   * none, so resolve it from the messages themselves — otherwise pinning in one
   * topic would reset and refetch the plate of every other open topic.
   */
  function isOurPinUpdate(threadId: number | undefined, updatedMids: number[] | undefined) {
    if(threadId) return threadId === chat.threadId;
    if(!chat.threadId || !chat.isForum || !updatedMids?.length) return true;
    return updatedMids.some((mid) => {
      const message = chat.getMessage(mid);
      // not cached — can't rule it out, so assume it's ours and refetch
      return !message || getMessageThreadId(message, {isForum: true}) === chat.threadId;
    });
  }

  // * `updatedMids`, not `mids`: the closure's own `mids` (this plate's pin list)
  // * is reset below and must not be shadowed by the event payload
  listenerSetter.add(rootScope)('peer_pinned_messages', ({peerId, threadId, mids: updatedMids}) => {
    if(peerId !== chat.peerId || !isOurPinUpdate(threadId, updatedMids)) return;
    // A pin update clears the persisted hidden state (`resetPinnedMessagesCache`),
    // so drop the local flag too — but leave the plate hidden: `_setPinnedMessage`
    // reveals it once we know what to show. Revealing here would flash the
    // previous pin, or an empty plate when the last one was just removed.
    userHidden = false;

    // Anchor the post-update display at the pin the user was looking at
    // — `setCorrectIndex(0)` would derive the new pin from whatever bubble
    // is at the viewport bottom, and after following a mid-list pin the
    // bottom-visible bubble usually has a mid greater than every remaining
    // pin, so the plate would snap to the newest pin (mids[0]) regardless
    // of where the user was browsing.
    //
    // That only applies while the user is actually walking the pin list
    // (`followPinnedMessage` sets `locked` / `waitForScrollBottom`, and the
    // plate then deliberately shows an older pin than the viewport implies).
    // Anywhere else the viewport is the truth — pinning a new message while
    // sitting at the bottom of the chat must move the plate onto that new
    // pin, not keep the previous one with a bumped counter.
    // `waitForScrollBottom` is cleared by the first downward wheel/touch, so it
    // can still be set while the user is already sitting at the end of the
    // history (chat opened on an unread message just above the bottom). Reading
    // the viewport keeps the invariant: at the end of the chat the plate shows
    // the newest pin.
    const scrollable = chat.bubbles.scrollable;
    const atHistoryEnd = scrollable.loadedAll.bottom && scrollable.isScrolledToEnd;
    const anchorMid = locked || (waitForScrollBottom && !atHistoryEnd) ? pinnedMid : 0;

    loadedTop = loadedBottom = false;
    pinnedIndex = -1;
    pinnedMid = 0;
    count = 0;
    mids = [];
    offsetIndex = 0;
    pinnedMaxMid = 0;

    if(anchorMid) {
      // Fetch around the anchor so the new mids window contains its
      // neighbours, then re-position at the anchor. If still pinned,
      // testMid finds it exactly; if unpinned, it falls onto the
      // next-older pin (the one now occupying the same slot).
      const promise = getCurrentIndexPromise ??= getCurrentIndex(anchorMid, false);
      promise.then(() => {
        if(count) testMid(anchorMid);
      });
    } else {
      setCorrectIndex(0);
    }
  });

  listenerSetter.add(rootScope)('peer_pinned_hidden', ({peerId, threadId}) => {
    // hiding is per-peer / per-topic, so it must match this plate's scope exactly
    if(peerId !== chat.peerId || (threadId || undefined) !== (chat.threadId || undefined)) return;
    userHidden = true;
    plateSetHidden(true);
  });

  // ────────────────────────────────────────────────────────────────────────
  // Implementation
  // ────────────────────────────────────────────────────────────────────────

  const setPinnedMessageDebounced = debounce(() => _setPinnedMessage(), 100, true, true);

  function setCorrectIndex(lastScrollDirection?: number) {
    const bound = log.bindPrefix('setCorrectIndex');
    if(destroyed) {
      return;
    }

    if(isStatic) {
      debug && bound('not needed, static');
      return;
    }

    if(locked || userHidden) {
      debug && bound('not needed 1');
      return;
    }

    if((loadedBottom || loadedTop) && !count) {
      debug && bound('not needed 2');
      return;
    }

    const el = chat.bubbles.getBubbleByPoint('bottom');
    if(!el) {
      debug && bound('no element');
      return;
    }

    const mid = el.dataset.mid;
    debug && bound('direction', lastScrollDirection, 'mid', mid);
    if(mid !== undefined) {
      testMid(+mid, lastScrollDirection);
    }
  }

  const setCorrectIndexThrottled = throttle(setCorrectIndex, 100, false);

  function testMid(mid: number, lastScrollDirection?: number) {
    if(isStatic) return;
    if(userHidden) return;
    // Same guard as `setCorrectIndex`: the list is loaded and there is nothing
    // pinned here. Without it every direct `testMid` (the topbar fires one on
    // each jump-to-message) falls through to another `getCurrentIndex` fetch.
    if((loadedBottom || loadedTop) && !count) return;

    let currentIndex: number = mids.findIndex((_mid) => _mid <= mid);
    if(currentIndex !== -1 && !isNeededMore(currentIndex)) {
      currentIndex += offsetIndex;
    } else if(loadedTop && mid < mids[mids.length - 1]) {
      currentIndex = mids.length - 1 + offsetIndex;
    } else {
      return getCurrentIndexPromise ??= getCurrentIndex(mid, lastScrollDirection !== undefined);
    }

    const newPinnedMid = mids.find((_mid) => _mid <= mid) || mids[mids.length - 1];
    // Also detect pin-mid drift at the same numeric index — e.g. a new pin
    // pushed the previous "newest" down, so `pinnedIndex=0` still matches
    // but the actual pin at that slot is different. Without this check
    // the plate would keep rendering the stale hint after the server data
    // resolves.
    const changed = pinnedIndex !== currentIndex || pinnedMid !== newPinnedMid;
    if(changed) {
      if(waitForScrollBottom && lastScrollDirection !== undefined) {
        if(pinnedIndex === 0 || pinnedIndex > currentIndex) { // если не скроллил вниз и пытается поставить нижний пиннед - выйти
          return;
        }
      }

      pinnedIndex = currentIndex;
      pinnedMid = newPinnedMid;
      return setPinnedMessageDebounced();
    }
  }

  function isNeededMore(currentIndex: number) {
    return (count > LOAD_COUNT &&
      (
        (!loadedBottom && currentIndex <= LOAD_OFFSET) ||
        (!loadedTop && (count - 1 - currentIndex) <= LOAD_OFFSET)
      )
    );
  }

  async function getCurrentIndex(mid: number, correctAfter = true) {
    if(loading) return;
    loading = true;

    try {
      const bound = debug ? log.bindPrefix('getCurrentIndex') : undefined;
      bound && bound('start', mid, correctAfter);

      let gotRest = false;
      const promises = [
        managers.appMessagesManager.getHistory({
          peerId: chat.peerId,
          inputFilter: {_: 'inputMessagesFilterPinned'},
          offsetId: mid,
          limit: LOAD_COUNT,
          backLimit: LOAD_COUNT,
          threadId: chat.threadId,
          needRealOffsetIdOffset: true
        }).then((r) => {
          gotRest = true;
          return r;
        })
      ];

      if(!pinnedMaxMid) {
        const promise = managers.appMessagesManager.getPinnedMessage(
          chat.peerId,
          chat.threadId
        ).then((p) => {
          if(!p.maxId || destroyed) return;
          pinnedMaxMid = p.maxId;

          if(!gotRest && correctAfter) {
            mids = [pinnedMaxMid];
            count = p.count;
            pinnedIndex = 0;
            pinnedMid = mids[0];
            setPinnedMessageDebounced();
          }
        });

        promises.push(promise as any);
      }

      const result = (await Promise.all(promises))[0];
      if(destroyed) return;

      const history = result.history;

      let backLimited = history.findIndex((_mid) => _mid <= mid);
      if(backLimited === -1) {
        backLimited = history.length;
      }

      offsetIndex = Math.max(0, result.offsetIdOffset) ? result.offsetIdOffset - backLimited : 0;
      const oldCount = count;
      const oldPinnedMid = pinnedMid;
      mids = history.slice();
      count = result.count;

      if(!count) {
        // Nothing is pinned in this scope — drop the pin we were showing so
        // the `pinnedMessages` getter stops reporting a phantom hint into
        // `ChatSavedPosition`, which would re-seed (and re-flash) the plate
        // on the next open of this peer/topic.
        pinnedMid = 0;
        pinnedIndex = -1;
        plateSetHidden(true);
      }

      loadedTop = (offsetIndex + mids.length) === count;
      loadedBottom = !offsetIndex;

      bound && bound('result', mid, result, backLimited, offsetIndex, loadedTop, loadedBottom);

      // If `prepareInitial` seeded a stale hint (e.g. count=1 from
      // `fullPeer.pinned_msg_id` while the real pinned count is 2, or a
      // new pin was added that shifted what mids[0] is), the upcoming
      // `setCorrectIndex` → `testMid` may not fully reconcile in one
      // task: it sees the same numeric `pinnedIndex` and skips. Reconcile
      // `pinnedMid` against the fresh window here so the sync first
      // `_setPinnedMessage` already paints with the right pin.
      const reconciledMid = mids[pinnedIndex - offsetIndex];
      if(oldCount !== count || (reconciledMid && oldPinnedMid !== reconciledMid)) {
        if(reconciledMid) pinnedMid = reconciledMid;
        setPinnedMessageDebounced();
      }
    } catch(err) {
      // * what came back after the chat was gone was dropped
      if(destroyed) return;
      log.error('getCurrentIndex error', err);
    }

    loading = false;
    // Clear before the calls below: either of them may start a fresh fetch and
    // store its promise here — resetting afterwards would drop that reference
    // and let the next caller kick off a duplicate request.
    getCurrentIndexPromise = undefined;

    if(locked) {
      testMid(mid);
    } else if(correctAfter) {
      setCorrectIndex(0);
    }
  }

  function setScrollDownListener() {
    waitForScrollBottom = true;

    if(!scrollDownListenerSetter) {
      scrollDownListenerSetter = new ListenerSetter();
      handleScrollSideEvent(chat.bubbles.scrollable.container, 'bottom', () => {
        unsetScrollDownListener();
      }, scrollDownListenerSetter);
    }
  }

  function unsetScrollDownListener(refreshPosition = true) {
    waitForScrollBottom = false;

    if(scrollDownListenerSetter) {
      scrollDownListenerSetter.removeAll();
      scrollDownListenerSetter = undefined;
    }

    if(refreshPosition) {
      setCorrectIndex(0);
    }
  }

  async function handleFollowingPinnedMessage() {
    locked = true;

    debug && log('handleFollowingPinnedMessage');
    try {
      setScrollDownListener();

      const setPeerPromise = chat.setPeerPromise;
      if(setPeerPromise instanceof Promise) {
        await setPeerPromise;
      }

      await getHeavyAnimationPromise();

      getCurrentIndexPromise && await getCurrentIndexPromise;

      debug && log('handleFollowingPinnedMessage: unlock');
      locked = false;
    } catch(err) {
      log.error('handleFollowingPinnedMessage error:', err);

      locked = false;
      waitForScrollBottom = false;
      setCorrectIndex(0);
    }
  }

  function followPinnedMessage(mid: number) {
    const message = chat.getMessage(mid);
    if(!message) {
      return;
    }

    chat.setMessageId({lastMsgId: mid});
    (chat.setPeerPromise || Promise.resolve()).then(() => { // * debounce fast clicker
      handleFollowingPinnedMessage();
      // wrap to the newest pin from the last one. `pinnedMaxMid` is still 0 when
      // the plate was painted from a hint and nothing has been fetched yet —
      // `testMid(0)` would land on the OLDEST pin, reversing the cycle.
      const wrapMid = pinnedMaxMid || mids[0] || mid;
      testMid(pinnedIndex >= (count - 1) ? wrapMid : mid - 1);
    });
  }

  async function _setPinnedMessage(skipReveal = false) {
    const seq = ++renderSeq;
    if(count) {
      const message = chat.getMessage(pinnedMid);

      const isLast = pinnedIndex === 0;
      animatedCounter.container.classList.toggle('is-last', isLast);
      if(!isLast) {
        animatedCounter.setCount(count - pinnedIndex);
      }

      const fromTop = pinnedIndex > wasPinnedIndex;
      debug && log('setPinnedMessage: fromTop', fromTop, pinnedIndex, wasPinnedIndex);

      const writeTo = animatedSubtitle.getRow(pinnedIndex);
      // * the message's text: ordered and truncated by its own direction
      setDirection(writeTo);
      const writeMediaTo = animatedMedia.getRow(pinnedIndex);
      writeMediaTo.classList.add('pinned-message-media');
      const loadPromises: Promise<any>[] = [];
      const isMediaSet = await wrapReplyDivAndCaption({
        titleEl: null,
        subtitleEl: writeTo,
        message,
        mediaEl: writeMediaTo,
        loadPromises,
        animationGroup: chat.animationGroup,
        isSensitive: chat.isSensitive || isMessageSensitive(message),
        textColor: 'primary-text-color',
        canTranslate: translatesMessage(chat.type, message as Message.message),
        middleware: animatedSubtitle.getRow(pinnedIndex).middlewareHelper.get()
      });

      await Promise.all(loadPromises);

      // a newer run started while we were wrapping — it owns the plate now
      if(seq !== renderSeq) {
        return;
      }

      setIsMedia(isMediaSet);

      // Flip the plate visible only after content (text + media) is in
      // the DOM — otherwise the user sees an empty plate for a paint
      // frame while wrapReplyDivAndCaption is still resolving.
      if(!skipReveal) {
        plateSetHidden(false);
      }

      animatedSubtitle.animate(pinnedIndex, wasPinnedIndex);
      if(isMediaSet) {
        animatedMedia.animate(pinnedIndex, wasPinnedMediaIndex);
        wasPinnedMediaIndex = pinnedIndex;
      } else {
        animatedMedia.clearRows();
      }

      pinnedMessageBorder.render(count, count - pinnedIndex - 1);
      wasPinnedIndex = pinnedIndex;
      plate.container.dataset.mid = '' + message.mid;
      updateActionButton(message as Message.message);
    } else {
      plateSetHidden(true);
      wasPinnedIndex = 0;
      // nothing to open anymore — `topbar.openPinned(true)` reads this
      delete plate.container.dataset.mid;
      updateActionButton();
    }

    setIsMany(count > 1);
  }

  function getSingleInlineButton(message?: Message.message): KeyboardInlineButton | undefined {
    const replyMarkup = message?.reply_markup;
    if(replyMarkup?._ !== 'replyInlineMarkup') return;
    const rows = replyMarkup.rows;
    if(rows.length !== 1 || rows[0].buttons.length !== 1) return;
    const button = rows[0].buttons[0];
    return button.text ? button : undefined;
  }

  function updateActionButton(message?: Message.message) {
    actionMessage = message;
    // * a sender whose links and buttons the chat holds back gets no button here either. The chat knows nothing of the
    // * sender only when it has gone on to another peer before this plate is replaced: no button till then
    actionHeldBack = !!message && (chat.bubbles.hidesMessageLinks(message) ?? true);
    if(actionHeldBack) message = undefined;

    const oldBtn = actionContainer.querySelector(
      '.pinned-container-action-button:not(.is-leaving)'
    ) as HTMLElement | null;
    const oldMiddleware = customButtonMiddleware;
    customButtonMiddleware = undefined;

    let newBtn: HTMLElement | undefined;
    let buttonText: string | undefined;

    // Join-call button: when the pinned message is a `telegram_call` web-page
    // preview, reuse the exact onclick the bubble web-page renderer attaches
    // (wrapUrl → internal-link dispatch), gated to that single type so no other
    // preview type produces an action here. Labelled `PinnedJoinCall`.
    const media = message?.media;
    const webPage = media?._ === 'messageMediaWebPage' ? media.webpage : undefined;
    const onCallClick = webPage && getWebPageActionOnClick(webPage, ['telegram_call'], message.fromId);

    if(onCallClick) {
      buttonText = I18n.format('PinnedJoinCall', true);
      newBtn = createCustomActionButton({
        text: i18n('PinnedJoinCall'),
        onClick: onCallClick
      });
    } else {
      const button = getSingleInlineButton(message);
      if(button) {
        const middleware = getMiddleware();
        const handler = getKeyboardButtonHandler({
          button,
          chat,
          message,
          wrapOptions: {
            middleware: middleware.get(),
            textColor: 'white'
          }
        });

        if(handler) {
          buttonText = button.text;
          newBtn = createCustomActionButton({
            text: handler.text,
            onClick: handler.onClick,
            as: handler.as
          });
          handler.refCallbacks.forEach((cb) => cb(newBtn));
          customButtonMiddleware = middleware;
        } else {
          middleware.destroy();
        }
      }
    }

    if(newBtn) {
      actionContainer.append(newBtn);

      // Measure the actual button width: text + horizontal padding (1rem each side = 32px),
      // capped at the button's max-width (10rem = 160px). Add a small gap so the wrapper
      // text doesn't run flush against the button.
      const BUTTON_PADDING_X = 32;
      const BUTTON_MAX_WIDTH = 160;
      const TEXT_TO_BUTTON_GAP = 8;
      const textWidth = getTextWidth(buttonText, FontFullBold);
      const buttonWidth = Math.min(Math.ceil(textWidth) + BUTTON_PADDING_X, BUTTON_MAX_WIDTH) - 48;
      plate.container.style.setProperty('--action-button-width', `${buttonWidth + TEXT_TO_BUTTON_GAP}px`);
    }

    setHasCustomActionButton(!!newBtn);

    if(oldBtn) {
      oldBtn.classList.add('is-leaving');
      // * a button going takes no key while it fades either (one held back among them): the class keeps only the
      // * pointer off it
      oldBtn.inert = true;
      const timeout = window.setTimeout(() => {
        leavingButtonTimeouts.delete(timeout);
        oldBtn.remove();
        oldMiddleware?.destroy();
      }, 200);
      leavingButtonTimeouts.add(timeout);
    }
  }

  function refreshActionButton() {
    const heldBack = actionMessage && chat.bubbles.hidesMessageLinks(actionMessage);
    if(heldBack !== undefined && heldBack !== actionHeldBack) {
      updateActionButton(actionMessage);
    }
  }

  /**
   * Build the cross-fading action button. The TopbarPlate.ActionButton primitive
   * is intentionally JSX-only; here we need an imperative one because the swap
   * (old.is-leaving + remove after 200ms) is driven from `updateActionButton`.
   */
  function createCustomActionButton(opts: {
    text: HTMLElement | DocumentFragment | string,
    onClick?: (e: Event) => void,
    as?: 'button' | 'a'
  }): HTMLElement {
    const btn = document.createElement(opts.as || 'button');
    btn.classList.add(
      'pinned-container-action-button',
      'pinned-message-action-button'
    );
    // The label follows its text, but the button's logical inset follows the interface.
    const label = document.createElement('span');
    label.classList.add('pinned-message-action-label', 'text-overflow-no-wrap');
    setDirection(label);
    if(typeof opts.text === 'string') {
      label.textContent = opts.text;
    } else {
      label.append(opts.text);
    }
    btn.append(label);
    if(opts.onClick) {
      attachClickEvent(btn, opts.onClick, {listenerSetter});
    }
    return btn;
  }

  // ────────────────────────────────────────────────────────────────────────
  // Controller
  // ────────────────────────────────────────────────────────────────────────

  const controller: ChatPinnedMessageController = {
    container: plate.container,
    height: plate.height,
    hidden: plate.hidden,
    setHidden: plate.setHidden,
    isVisible: plate.isVisible,
    isUserHidden: () => userHidden,
    setUserHidden: (v: boolean) => {
      userHidden = v;
      if(v) plateSetHidden(true);
      else if(count > 0) plateSetHidden(false);
    },
    isLocked: () => locked,
    testMid,
    setCorrectIndex,
    setCorrectIndexThrottled,
    handleFollowingPinnedMessage,
    unsetScrollDownListener,
    setStaticMessage: (mid: number) => {
      pinnedMid = mid;
      count = 1;
      pinnedIndex = 0;
      _setPinnedMessage();
    },
    get pinnedMessages() {
      return pinnedMid ? {mid: pinnedMid, index: pinnedIndex, count} : undefined;
    },
    prepareInitial: async({mid, index, count: hintCount}) => {
      if(userHidden || !mid || pinnedMid === mid) return;
      if(!chat.getMessage(mid)) return;
      pinnedMid = mid;
      pinnedIndex = index ?? 0;
      count = Math.max(hintCount ?? 1, pinnedIndex + 1);
      await _setPinnedMessage(true);
      prepared = true;
    },
    revealPrepared: () => {
      if(!prepared) return;
      prepared = false;
      // the real list resolved to empty while we were preparing — nothing to show
      if(!count) return;
      // * the sender's settings may have come to the chat after the plate was prepared, while the old plate was still up
      refreshActionButton();
      plateSetHidden(false);
    },
    refreshActionButton,
    destroy: () => {
      destroyed = true;
      // deferred work would otherwise run against destroyed rows / a detached plate
      setPinnedMessageDebounced.clearTimeout();
      setCorrectIndexThrottled.clear();
      leavingButtonTimeouts.forEach((timeout) => window.clearTimeout(timeout));
      leavingButtonTimeouts.clear();
      animatedMedia.destroy();
      animatedSubtitle.destroy();
      animatedCounter.destroy();
      customButtonMiddleware?.destroy();
      customButtonMiddleware = undefined;
      listenerSetter.removeAll();
      unsetScrollDownListener(false);
      plate.destroy();
    }
  };

  return controller;
}
