import type ChatTopbar from '@components/chat/topbar';
import showPinMessagePopup from '@components/popups/unpinMessage';
import PinnedMessageBorder from '@components/chat/pinnedMessageBorder';
import {wrapReplyDivAndCaption} from '@components/chat/replyContainer';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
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
import noop from '@helpers/noop';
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

/** Top-level so solid-refresh can swap it on HMR; the factory's closure state survives because the factory is not re-invoked. */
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
  setUserHidden: (hidden: boolean) => void,
  isUserHidden: () => boolean,
  isLocked: () => boolean,

  testMid: (mid: number | undefined, lastScrollDirection?: number) => void,
  setCorrectIndex: (lastScrollDirection?: number) => void,
  setCorrectIndexThrottled: (lastScrollDirection?: number) => void,
  handleFollowingPinnedMessage: () => Promise<void>,
  unsetScrollDownListener: (refreshPosition?: boolean) => void,

  setStaticMessage: (mid: number) => void,

  readonly pinnedMessages: {mid: number, index: number, count: number} | undefined,
  /**
   * Populate state and content from a hint (saved plate state or just a
   * mid from `fullPeer.pinned_msg_id`) but keep the plate visually hidden.
   * Pair with `revealPrepared`, called sync from `topbar.finishPeerChange`
   * after `Promise.all(promises)` so plate and bubbles paint together.
   * Returns a promise that resolves once `prepared` flips true.
   */
  prepareInitial: (data: {mid: number, index?: number, count?: number}) => Promise<void>,
  revealPrepared: () => void,
  refreshActionButton: () => void
};

export default function createChatPinnedMessage(
  topbar: ChatTopbar,
  chat: Chat,
  managers: AppManagers
): ChatPinnedMessageController {
  const log = logger('PM');
  const debug = true;

  const animatedSubtitle = new AnimatedSuper();
  const animatedMedia = new AnimatedSuper();
  animatedMedia.container.classList.add('pinned-message-media-container');
  const animatedCounter = new AnimatedCounter({reverse: true});
  const pinnedMessageBorder = new PinnedMessageBorder();
  let wasPinnedIndex = 0;
  let wasPinnedMediaIndex = 0;
  let customButtonMiddleware: MiddlewareHelper | undefined;
  let actionMessage: Message.message | undefined;
  let actionHeldBack = false;
  /**
   * Bumped by every `_setPinnedMessage` run. The function awaits content
   * wrapping, and the debounce can have two runs in flight (first + last), so a
   * slower earlier run must not commit its pin over the newer one.
   */
  let renderSeq = 0;
  const leavingButtonTimeouts = new Set<number>();

  const listenerSetter = new ListenerSetter();
  let scrollDownListenerSetter: ListenerSetter | undefined;

  let mids: number[] = [];
  let offsetIndex = 0;
  let count: number | null = 0;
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
  const getThreadId = () => chat.threadId || chat.monoforumThreadId;
  let plateSetHidden!: (hidden: boolean) => void;

  let prepared = false;

  const [isMedia, setIsMedia] = createSignal(false);
  const [isMany, setIsMany] = createSignal(false);
  const [hasCustomActionButton, setHasCustomActionButton] = createSignal(false);

  // * the list goes on into the group this one was made from: nothing is unpinned there any more, and its ids are not of this chat
  const isPinnedHere = () => !!pinnedMid && (chat.getMessage(pinnedMid)?.peerId ?? chat.peerId) === chat.peerId;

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
        // * the pins may have changed under the open menu, and no id here means all of them
        if(!isPinnedHere()) return;
        showPinMessagePopup(chat.peerId, pinnedMid, true, undefined, getThreadId());
      },
      verify: () => isPinnedHere() && managers.appPeersManager.canPinMessage(chat.peerId)
    }, {
      icon: 'eyecross',
      text: 'Popup.Unpin.HideTitle',
      onClick: () => {
        showPinMessagePopup(chat.peerId, 0, true, undefined, getThreadId());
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
    if(canPin && !isPinnedHere()) return;
    showPinMessagePopup(
      chat.peerId,
      canPin ? pinnedMid : 0,
      true,
      undefined,
      getThreadId()
    );
  }, {listenerSetter});

  const actionContainer = document.createElement('div');
  actionContainer.classList.add('pinned-message-action');
  actionContainer.append(btnUnpin);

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

  /**
   * Does a pin update touch the list this plate renders? A thread-scoped update
   * (unpin-all inside a topic) names its topic; a plain pin/unpin update names
   * none, so resolve it from the messages themselves — otherwise pinning in one
   * topic would reset and refetch the plate of every other open topic.
   */
  function isOurPinUpdate(threadId: number | undefined, updatedMids: number[] | undefined) {
    const ownThreadId = getThreadId();
    // the list of all of a channel's direct messages holds the pins of each thread
    if(threadId) return threadId === ownThreadId || (!ownThreadId && chat.isMonoforum);
    if(!ownThreadId || !(chat.isForum || chat.isMonoforum) || !updatedMids?.length) return true;
    return updatedMids.some((mid) => {
      const message = chat.getMessage(mid);
      // not cached — can't rule it out, so assume it's ours and refetch
      return !message || getMessageThreadId(message, {isForum: chat.isForum}) === ownThreadId;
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
    readPinsAnew();
  });

  // * pins changed during a long gap come with no update; a plate the user hid is left hidden
  listenerSetter.add(rootScope)('history_reload', (peerId) => {
    if(peerId === chat.peerId && !isStatic && !userHidden) readPinsAnew();
  });

  listenerSetter.add(rootScope)('state_cleared', () => {
    if(!isStatic && !userHidden) readPinsAnew();
  });

  function readPinsAnew() {
    // Anchor at the pin being browsed only while the user walks the pin list (`locked` / `waitForScrollBottom`);
    // elsewhere the viewport decides. `waitForScrollBottom` can stay set at the end of the history, so read the viewport.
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
      const promise = getCurrentIndexPromise ??= getCurrentIndex(anchorMid, false);
      promise.then(() => {
        if(count !== 0) testMid(anchorMid);
      });
    } else {
      setCorrectIndex(0);
    }
  }

  listenerSetter.add(rootScope)('peer_pinned_hidden', ({peerId, threadId}) => {
    if(peerId !== chat.peerId || (threadId || undefined) !== (getThreadId() || undefined)) return;
    userHidden = true;
    plateSetHidden(true);
  });

  const setPinnedMessageDebounced = debounce(() => _setPinnedMessage(), 100, true, true);

  listenerSetter.add(rootScope)('message_edit', ({storageKey, peerId, mid}) => {
    if(userHidden || mid !== pinnedMid || storageKey !== apiManagerProxy.getHistoryMessagesStorage(peerId) || chat.getMessage(mid)?.peerId !== peerId) return;
    setPinnedMessageDebounced();
  });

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

    if((loadedBottom || loadedTop) && count === 0) {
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

  function testMid(mid: number | undefined, lastScrollDirection?: number) {
    if(isStatic) return;
    if(userHidden) return;
    // Same guard as `setCorrectIndex`: the list is loaded and there is nothing
    // pinned here. Without it every direct `testMid` (the topbar fires one on
    // each jump-to-message) falls through to another `getCurrentIndex` fetch.
    if((loadedBottom || loadedTop) && count === 0) return;

    let currentIndex: number = mid !== undefined ? mids.findIndex((_mid) => _mid <= mid) : -1;
    if(currentIndex !== -1 && !isNeededMore(currentIndex)) {
      currentIndex += offsetIndex;
    } else if(loadedTop && mid !== undefined && mid < mids[mids.length - 1]) {
      currentIndex = mids.length - 1 + offsetIndex;
    } else {
      return getCurrentIndexPromise ??= getCurrentIndex(mid, lastScrollDirection !== undefined);
    }

    const newPinnedMid = (mid !== undefined && mids.find((_mid) => _mid <= mid)) || mids[mids.length - 1];
    // Also detect pin-mid drift at the same numeric index — e.g. a new pin
    // pushed the previous "newest" down, so `pinnedIndex=0` still matches
    // but the actual pin at that slot is different. Without this check
    // the plate would keep rendering the stale hint after the server data
    // resolves.
    const changed = pinnedIndex !== currentIndex || pinnedMid !== newPinnedMid;
    if(changed) {
      if(waitForScrollBottom && lastScrollDirection !== undefined) {
        if(pinnedIndex === 0 || pinnedIndex > currentIndex) {
          return;
        }
      }

      pinnedIndex = currentIndex;
      pinnedMid = newPinnedMid;
      return setPinnedMessageDebounced();
    }
  }

  function isNeededMore(currentIndex: number) {
    const total = count ?? (offsetIndex + mids.length);
    return ((count === null || count > LOAD_COUNT) &&
      (
        (!loadedBottom && currentIndex <= LOAD_OFFSET) ||
        (!loadedTop && (total - 1 - currentIndex) <= LOAD_OFFSET)
      )
    );
  }

  async function getCurrentIndex(mid: number | undefined, correctAfter = true) {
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
          monoforumThreadId: chat.monoforumThreadId,
          needRealOffsetIdOffset: true
        }).then((r) => {
          gotRest = true;
          return r;
        })
      ];

      if(!pinnedMaxMid) {
        const promise = managers.appMessagesManager.getPinnedMessage(
          chat.peerId,
          getThreadId()
        ).then((p) => {
          if(!p.maxId || destroyed) return;
          pinnedMaxMid = p.maxId;

          if(!gotRest && correctAfter) {
            mids = [pinnedMaxMid];
            count = p.count ?? null;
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

      // offsetIdOffset counts the anchor itself when it is pinned.
      let backLimited = mid !== undefined ? history.findIndex((_mid) => _mid < mid) : -1;
      if(backLimited === -1) {
        backLimited = history.length;
      }

      const offsetIdOffset = result.offsetIdOffset ?? 0;
      offsetIndex = Math.max(0, offsetIdOffset) ? offsetIdOffset - backLimited : 0;
      const oldCount = count;
      const oldPinnedMid = pinnedMid;
      mids = history.slice();
      count = result.count;

      if(count === 0 || (count === null && !mids.length && result.isEnd.both)) {
        // Nothing is pinned in this scope — drop the pin we were showing so
        // the `pinnedMessages` getter stops reporting a phantom hint into
        // `ChatSavedPosition`, which would re-seed (and re-flash) the plate
        // on the next open of this peer/topic.
        count = 0;
        pinnedMid = 0;
        pinnedIndex = -1;
        plateSetHidden(true);
      }

      loadedTop = count !== null ? (offsetIndex + mids.length) === count : result.isEnd.top;
      loadedBottom = count !== null ? !offsetIndex : result.isEnd.bottom;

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
      if(destroyed) return;
      log.error('getCurrentIndex error', err);
    }

    // * no pin, or none known since the lookup failed: nothing to keep room for till a later lookup finds one
    if(count === 0) {
      topbar.dropPinnedReserve(controller);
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

    chat.setMessageId({lastMsgId: mid, lastMsgPeerId: message.peerId});
    (chat.setPeerPromise || Promise.resolve()).then(() => {
      handleFollowingPinnedMessage();
      // wrap to the newest pin from the last one. `pinnedMaxMid` is still 0 when
      // the plate was painted from a hint and nothing has been fetched yet —
      // `testMid(0)` would land on the OLDEST pin, reversing the cycle.
      const wrapMid = pinnedMaxMid || mids[0] || mid;
      const isAtOldest = count !== null ? pinnedIndex >= (count - 1) : (loadedTop && pinnedIndex >= offsetIndex + mids.length - 1);
      testMid(isAtOldest ? wrapMid : mid - 1);
    });
  }

  async function _setPinnedMessage(skipReveal = false) {
    const seq = ++renderSeq;
    const hasPins = count !== 0 && (count !== null || mids.length > 0);
    if(hasPins) {
      const message = chat.getMessage(pinnedMid);
      if(!message) {
        return;
      }

      const isLast = pinnedIndex === 0;
      animatedCounter.container.classList.toggle('is-last', isLast || count === null);
      if(!isLast && count !== null) {
        animatedCounter.setCount(count - pinnedIndex);
      }

      const fromTop = pinnedIndex > wasPinnedIndex;
      debug && log('setPinnedMessage: fromTop', fromTop, pinnedIndex, wasPinnedIndex);

      const writeTo = animatedSubtitle.getRow(pinnedIndex);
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
        middleware: animatedSubtitle.rows[pinnedIndex].middleware.get()
      });

      await Promise.all(loadPromises);

      if(seq !== renderSeq) {
        return;
      }

      setIsMedia(isMediaSet);

      // Flip the plate visible only after content (text + media) is in
      // the DOM — otherwise the user sees an empty plate for a paint
      // frame while wrapReplyDivAndCaption is still resolving.
      if(!skipReveal && !userHidden) {
        plateSetHidden(false);
      }

      animatedSubtitle.animate(pinnedIndex, wasPinnedIndex);
      if(isMediaSet) {
        animatedMedia.animate(pinnedIndex, wasPinnedMediaIndex);
        wasPinnedMediaIndex = pinnedIndex;
      } else {
        animatedMedia.clearRows();
      }

      const displayCount = count ?? mids.length;
      pinnedMessageBorder.render(displayCount, displayCount - pinnedIndex - 1);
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

    setIsMany(count !== null ? count > 1 : (mids.length > 1 || !loadedTop || !loadedBottom));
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

    const media = message?.media;
    const webPage = media?._ === 'messageMediaWebPage' ? media.webpage : undefined;
    const onCallClick = webPage && getWebPageActionOnClick(webPage, ['telegram_call'], message?.fromId);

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
          const btn = newBtn = createCustomActionButton({
            text: handler.text,
            onClick: handler.onClick,
            as: handler.as
          });
          handler.refCallbacks.forEach((cb) => cb(btn));
          customButtonMiddleware = middleware;
        } else {
          middleware.destroy();
        }
      }
    }

    if(newBtn) {
      actionContainer.append(newBtn);

      const BUTTON_PADDING_X = 32;
      const BUTTON_MAX_WIDTH = 160;
      const TEXT_TO_BUTTON_GAP = 8;
      const textWidth = getTextWidth(buttonText ?? '', FontFullBold);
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
      else if(count !== 0 && (count !== null || mids.length > 0)) plateSetHidden(false);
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
      // * reopened after a lock, the discussion may be up before its post
      chat.getMessage(mid) || managers.appMessagesManager.reloadMessages(chat.peerId, [mid])
      .then(() => {
        if(!destroyed) _setPinnedMessage();
      }, noop);
    },
    get pinnedMessages() {
      return pinnedMid ? {mid: pinnedMid, index: pinnedIndex, count: count ?? mids.length} : undefined;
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
      if(count === 0) return;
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
