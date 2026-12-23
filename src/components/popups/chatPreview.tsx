import {createEffect, createMemo, createSignal, JSX, onCleanup, onMount, untrack, useContext} from 'solid-js';
import {getChatBackgroundFromFullPeer} from '@components/chat/chatTheme';
import PopupElement, {createPopup, PopupContext} from '@components/popups/indexTsx';
import Chat from '@components/chat/chat';
import {ChatBackground} from '@components/chat/bubbles/chatBackground';
import {ChatType} from '@components/chat/chatType';
import {NULL_PEER_ID} from '@appManagers/constants';
import themeController from '@helpers/themeController';
import mediaSizes from '@helpers/mediaSizes';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange} from '@helpers/appWindow';
import rootScope from '@lib/rootScope';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import replaceContent from '@helpers/dom/replaceContent';
import {useFullPeer} from '@stores/fullPeers';
import useIsNightTheme from '@hooks/useIsNightTheme';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import ListenerSetter from '@helpers/listenerSetter';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export type ChatPreviewAnchor = HTMLElement | {x: number, y: number} | {
  x: number, y: number, left: number, right: number, top: number, bottom: number
};

export type ChatPreviewOptions = {
  peerId: PeerId,
  threadId?: number,
  monoforumThreadId?: number,
  lastMsgId?: number,
  anchor?: ChatPreviewAnchor
};

export function chatPreviewAnchorFromDialogRow(li: HTMLElement): ChatPreviewAnchor {
  const rect = li.getBoundingClientRect();
  const columnEl = li.closest<HTMLElement>('#column-left, .sidebar-left');
  const columnRect = columnEl?.getBoundingClientRect();
  const isRTL = I18n.getIsRTL();
  const left = isRTL ? columnRect?.left ?? rect.left : rect.left;
  const right = isRTL ? rect.right : columnRect?.right ?? rect.right;
  return {
    x: isRTL ? left : right,
    y: rect.top + rect.height / 2,
    left,
    right,
    top: rect.top,
    bottom: rect.bottom
  };
}

export const CHAT_PREVIEW_POPUP_KIND = Symbol('chat-preview-popup');

const PREVIEW_W = 432;
const PREVIEW_H = 540;
const MARGIN = 8;

export default function showChatPreviewPopup(options: ChatPreviewOptions): void {
  if(!options.peerId || options.peerId === NULL_PEER_ID) return;

  PopupElement.getPopups(CHAT_PREVIEW_POPUP_KIND).forEach((p) => p.hide());

  const [show, setShow] = createSignal(true);
  const handle = {hide: () => setShow(false)};

  let containerEl!: HTMLDivElement;
  // Held in outer scope so `onClose` (fires before the 250ms close animation) can call
  // `chat.beforeDestroy()` while `onCleanup` (fires after the animation, inside Inner) does
  // the full teardown.
  let chatRef: Chat | undefined;

  function Inner() {
    const context = useContext(PopupContext);
    const middleware = untrack(() => context.middlewareHelper).get();
    const managers = untrack(() => context.managers);
    const listenerSetter = new ListenerSetter();

    let disposeResize: () => void, disposeWindowChange: () => void;

    const chat = new Chat(hotReloadGuard.appImManager, managers, false, {sharedMedia: true});
    chat.isPreview = true;
    chat.isStandalone = true;
    chat.onPreviewClose = () => handle.hide();
    chat.setType(ChatType.Chat);
    // The Chat constructor sized the padding before isPreview was set. Recompute it with the preview's shorter top bar.
    chat.recomputePaddings();
    chat.container.classList.add('chat-preview', 'active');
    chatRef = chat;

    // ChatBackground's peerId lookup only reads cached users. Load the full peer here so uncached users and channels get their own wallpaper.
    const fullPeer = useFullPeer(options.peerId);
    const isNight = useIsNightTheme();
    const resolvedBg = createMemo(() => getChatBackgroundFromFullPeer(fullPeer(), isNight()));

    // A preview Chat has `isPreview`, so `Chat.handleBackgrounds()` short-circuits and never runs
    // `applyContainerTheme` — the per-chat theme's outgoing-bubble vars (`--message-out-*`) are thus
    // missing on the container and outgoing bubbles fall back to the global :root palette. Mirror the
    // main chat: stash the resolved theme on the chat and apply it to its container. `isNight()` keeps
    // the effect re-firing on a day/night toggle while the preview is open so the theme re-resolves to
    // the right variant — the same role `useIsNightTheme` plays in `Chat._handleBackgrounds`.
    createEffect(() => {
      isNight();
      chat.currentTheme = resolvedBg().theme;
      chat.applyContainerTheme();
    });

    onMount(() => {
      positionFromAnchor(options.anchor);

      // setPeer triggers Chat.init() synchronously on the first call, which builds the
      // ChatInput tree (including the chat-input-control plate). After this returns the
      // plate exists; injecting now wires up our button into the centre slot before any
      // visible paint. The finish-peer-change pass later runs `finishPeerChange` which can
      // un-hide built-in buttons (botStart, joinBtn, …) — `keepOnlyOurButton` re-hides them
      // every time the plate's child list mutates so ours stays the only visible one.
      chat.setPeer({
        peerId: options.peerId,
        threadId: options.threadId,
        monoforumThreadId: options.monoforumThreadId,
        lastMsgId: options.lastMsgId
      });

      injectMarkUnreadButton();

      // Viewport resize moves the anchored dialog row underneath us — the popup was
      // positioned for the old layout and would float over the wrong target. Close instead
      // of trying to re-anchor; the user can Shift+Click again in the new layout. While the
      // client is popped into a Document PiP window the resize fires on THAT window, so
      // follow the active window rather than pinning the tab. Popping in/out of PiP itself
      // jumps the anchored row to a different-sized window — close on that too.
      disposeResize = bindActiveWindowListener((w) => w, 'resize', () => handle.hide());
      disposeWindowChange = onAppWindowChange(() => handle.hide());
    });

    onCleanup(() => {
      listenerSetter.removeAll();
      disposeResize?.();
      disposeWindowChange?.();
      chat.destroy();
      chatRef = undefined;
    });

    function positionFromAnchor(anchor: ChatPreviewAnchor) {
      if(!anchor) return;
      let ay: number, rectLeft: number, rectRight: number;
      if(anchor instanceof HTMLElement) {
        const r = anchor.getBoundingClientRect();
        ay = r.top + r.height / 2;
        rectLeft = r.left;
        rectRight = r.right;
      } else if('left' in anchor) {
        ay = anchor.y;
        rectLeft = anchor.left;
        rectRight = anchor.right;
      } else {
        ay = anchor.y;
        rectLeft = rectRight = anchor.x;
      }

      // Read the viewport from the active app window — while popped into a Document PiP
      // window the popup (and the anchored dialog row whose rect was measured against that
      // same viewport) lives in the PiP window, so the tab's `window.innerWidth/Height`
      // would clamp/centre against the wrong (background) size and throw the popup off-anchor.
      const appWindow = getAppWindow();
      const vw = appWindow.innerWidth || appWindow.document.documentElement.clientWidth;
      const vh = appWindow.innerHeight || appWindow.document.documentElement.clientHeight;

      // The popup defaults to a fixed 432×540, but on a handheld viewport that's wider
      // and/or taller than the screen. Shrink it to fit (leaving a MARGIN gutter on each
      // side) and expose the result as CSS vars the stylesheet reads. A non-positive
      // measurement (headless/jsdom) keeps the natural size — `vw - MARGIN * 2` would go
      // negative and collapse the popup.
      const width = vw > MARGIN * 2 ? Math.min(PREVIEW_W, vw - MARGIN * 2) : PREVIEW_W;
      const height = vh > MARGIN * 2 ? Math.min(PREVIEW_H, vh - MARGIN * 2) : PREVIEW_H;
      containerEl.style.setProperty('--preview-width', width + 'px');
      containerEl.style.setProperty('--preview-height', height + 'px');

      let left: number, top: number;
      if(mediaSizes.isMobile) {
        left = Math.max(MARGIN, (vw - width) / 2);
        top = Math.max(MARGIN, (vh - height) / 2);
      } else {
        const isRTL = I18n.getIsRTL();
        const afterRight = rectRight + MARGIN;
        const beforeLeft = rectLeft - width - MARGIN;
        left = isRTL ? beforeLeft : afterRight;
        top = ay - height / 2;

        const maxLeft = vw > MARGIN * 2 ? vw - width - MARGIN : Infinity;
        const maxTop = vh > MARGIN * 2 ? vh - height - MARGIN : Infinity;
        if(isRTL ? left < MARGIN && vw > MARGIN * 2 : left > maxLeft) {
          left = isRTL ? Math.min(maxLeft, afterRight) : Math.max(MARGIN, beforeLeft);
        }
        if(top < MARGIN) top = MARGIN;
        if(top > maxTop) top = maxTop;
      }

      containerEl.style.setProperty('--preview-left', left + 'px');
      containerEl.style.setProperty('--preview-top', top + 'px');
    }

    function injectMarkUnreadButton() {
      const plateCenter = chat.container.querySelector('.chat-input-control .chat-input-plate-center');
      if(!plateCenter) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.classList.add('btn-primary', 'btn-transparent', 'text-bold', 'chat-input-control-button', 'chat-input-plate-button');
      plateCenter.append(btn);

      const keepOnlyOurButton = () => {
        plateCenter.querySelectorAll<HTMLElement>(':scope > button').forEach((b) => {
          if(b !== btn && !b.classList.contains('hide')) b.classList.add('hide');
        });
      };
      keepOnlyOurButton();
      const observer = new MutationObserver(keepOnlyOurButton);
      observer.observe(plateCenter, {attributes: true, attributeFilter: ['class'], subtree: true, childList: true});
      middleware.onDestroy(() => observer.disconnect());

      const setLabel = (key: LangPackKey) => replaceContent(btn, i18n(key));
      setLabel('MarkAsRead');

      const refresh = async() => {
        const dialog = await getDialog();
        if(!dialog || !middleware()) return;
        const unread = await managers.appMessagesManager.isDialogUnread(dialog);
        if(!middleware()) return;
        setLabel(unread ? 'MarkAsRead' : 'MarkAsUnread');
      };
      refresh();

      subscribeOn(rootScope)('dialog_unread', (payload: {peerId: PeerId}) => {
        if(payload.peerId === options.peerId) refresh();
      });
      subscribeOn(rootScope)('dialogs_multiupdate', refresh);

      attachClickEvent(btn, async() => {
        const dialog = await getDialog();
        if(!dialog) return;
        const isUnread = await managers.appMessagesManager.isDialogUnread(dialog);
        if(options.monoforumThreadId) {
          managers.appMessagesManager.markDialogUnread({
            peerId: options.peerId,
            monoforumThreadId: options.monoforumThreadId,
            read: isUnread
          });
        } else if(isUnread) {
          if(!options.threadId) {
            managers.appMessagesManager.markDialogUnread({peerId: options.peerId, read: true});
          } else {
            const topMessage = (dialog as any).top_message;
            if(topMessage) {
              managers.appMessagesManager.readHistory({peerId: options.peerId, maxId: topMessage, threadId: options.threadId});
            }
          }
        } else if(!options.threadId) {
          managers.appMessagesManager.markDialogUnread({peerId: options.peerId});
        }
      }, {listenerSetter});
    }

    function getDialog() {
      return managers.dialogsStorage.getAnyDialog(
        options.peerId,
        (options.threadId || options.monoforumThreadId) ?? undefined
      );
    }

    return (
      <div class="chat-preview-wrapper">
        <div class="chat-preview-bg">
          <ChatBackground
            theme={resolvedBg().theme}
            wallPaper={resolvedBg().wallPaper}
            transition="auto"
            width={PREVIEW_W}
            height={PREVIEW_H}
            onHighlightColor={(hsla) => {
              if(chat?.container) {
                themeController.applyHighlightingColor({hsla, element: chat.container});
              }
            }}
          />
        </div>
        {chat.container}
      </div>
    );
  }

  // On desktop the preview is a tdesktop-style peek anchored next to the chatlist, so it
  // deliberately skips the dimmed overlay. On a handheld it's a centred modal instead —
  // bring the standard overlay back, otherwise the popup floats over the chat list with no
  // backdrop and reads as misplaced.
  createPopup(() => (
    <PopupElement
      class="popup-chat-preview"
      withoutOverlay={!mediaSizes.isMobile}
      show={show()}
      kind={CHAT_PREVIEW_POPUP_KIND}
      containerProps={{ref: (el: HTMLDivElement) => containerEl = el, 'aria-label': I18n.format('AccDescr.ChatPreview', true)}}
      onClose={() => chatRef?.beforeDestroy()}
    >
      <Inner />
    </PopupElement>
  ));
}
