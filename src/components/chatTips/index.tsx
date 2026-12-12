import {Component, createEffect, createSignal, createUniqueId, For, onCleanup, Show} from 'solid-js';
import {Dynamic, Portal, render} from 'solid-js/web';

import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import Modes from '@config/modes';
import {IS_MOBILE_SAFARI} from '@environment/userAgent';
import {useMediaSizes} from '@helpers/mediaSizes';
import classNames from '@helpers/string/classNames';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import I18n, {i18n} from '@lib/langPack';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import {useAppSettings} from '@stores/appSettings';

import animationIntersector from '@components/animationIntersector';
import Button from '@components/buttonTsx';
import Scrollable from '@components/scrollable2';

import AppearanceTipCard from '@components/chatTips/appearanceCard';
import ChatsTipCard from '@components/chatTips/chatsCard';
import StickersTipCard from '@components/chatTips/stickersCard';
import {TipSlotProvider} from '@components/chatTips/tipCard';
import styles from '@components/chatTips/chatTips.module.scss';

const TIPS: Component[] = [AppearanceTipCard, StickersTipCard, ChatsTipCard];

const SLIDE = 50;

const ANIMATION_GROUP = 'CHAT-TIPS';

const REVEAL_TIMEOUT = 2000;

function ChatTips(props: {page: HTMLElement}) {
  const mediaSizes = useMediaSizes();
  return (
    <Show when={!mediaSizes.isLessThanFloatingLeftSidebar}>
      <ChatTipsDeck page={props.page} />
    </Show>
  );
}

function ChatTipsDeck(props: {page: HTMLElement}) {
  // Through the guard, not `useCurrentPeerId`: that hook imports `appImManager` statically, and a
  // hot update hands the re-evaluated module a second, uninitialised copy of the singleton whose
  // `chat` is undefined — the render then throws and the deck disappears.
  const {appImManager, rootScope, themeController} = useHotReloadGuard();
  const [peerId, setPeerId] = createSignal(appImManager.chat.peerId);
  subscribeOn(appImManager)('peer_changed', (chat) => setPeerId(chat.peerId));

  const [appSettings, setAppSettings] = useAppSettings();

  const index = () => Math.min(appSettings.chatTips?.index ?? 0, TIPS.length - 1);
  const hidden = () => !!appSettings.chatTips?.hidden;

  const titleIds = TIPS.map(() => createUniqueId());
  const carouselId = createUniqueId();

  const [announcement, setAnnouncement] = createSignal('');
  let carousel: HTMLDivElement;

  const step = (by: number) => {
    const next = (index() + by + TIPS.length) % TIPS.length;
    setAppSettings('chatTips', 'index', next);
    setAnnouncement(carousel.ownerDocument.getElementById(titleIds[next])?.textContent ?? '');
  };

  const offsetOf = (i: number) =>
    (i - index() + TIPS.length) % TIPS.length === 1 ? `${SLIDE}px` : `${-SLIDE}px`;

  const shown = () => !peerId();

  const [revealed, setRevealed] = createSignal(false);
  const onTipReady = (i: number) => i === index() && setRevealed(true);
  const revealTimeout = setTimeout(() => setRevealed(true), REVEAL_TIMEOUT);
  onCleanup(() => clearTimeout(revealTimeout));

  const folded = () => hidden() || !revealed();

  // Park the cards' animations whenever they aren't on screen. `lockGroup` alone only stops new
  // playback — the stickers already running have to be paused explicitly, since the intersection
  // observer still counts them as on-screen (the deck is hidden with `visibility`, not unmounted).
  // `unlockGroup` re-checks the group on its own and picks them back up.
  createEffect(() => {
    if(shown() && !folded()) {
      animationIntersector.unlockGroup(ANIMATION_GROUP);
      animationIntersector.refreshGroup(ANIMATION_GROUP);
    } else {
      animationIntersector.lockGroup(ANIMATION_GROUP);
      animationIntersector.checkAnimations(true, ANIMATION_GROUP);
    }
  });
  onCleanup(() => animationIntersector.unlockGroup(ANIMATION_GROUP));

  // A waiting card is only faded out, and the intersection observer counts what is on it as on
  // screen: the trending stickers looped unseen behind the card in front. Nothing under a card
  // plays until it is the one showing.
  const holdWhileWaiting = (slot: HTMLElement, i: () => number) => {
    createEffect(() => {
      if(i() !== index()) {
        onCleanup(animationIntersector.holdUnder(slot));
      }
    });
  };

  // The pill, the nav pills and the corner toggle are drawn like service messages, so they follow
  // `--message-highlighting-color` — which a chat with a custom theme republishes on the document
  // root, repainting them in that chat's colour the instant it opens. Give each of these root
  // elements its own copy that shadows the document's. Called with no `hsla`, the helper resolves
  // the GLOBAL theme's own service colour rather than reading the root, so it can't pick up a
  // chat's value and there is no moment at which sampling would be wrong. The toggle needs its
  // own call — it is portalled to the body, so it inherits nothing from the host.
  const pinServiceColor = (el: HTMLElement) => {
    const sync = () => themeController.applyHighlightingColor({element: el});

    sync();
    subscribeOn(rootScope)('theme_changed', sync);
  };

  return (
    <div ref={pinServiceColor} class={classNames(styles.host, !shown() && styles.hostHidden)}>
      {/* Portalled to the page and fixed, the way the auth flow pins its corner buttons.
          `#column-center` carries a translateX that centres the chat beside the sidebar, so its
          box overflows the viewport on the right — anything pinned to that box's own corner
          lands off-screen. The page has no transform of its own, and when it steps back behind
          the sign-in screens of another account (`@lib/accounts/addAccount`), the button goes
          with it. The element itself, not its id: it moves between the tab and a PiP window,
          and the deck can mount again before the page is back in the document it is looked up in. */}
      <Show when={shown()}>
        <Portal mount={props.page}>
          <Button.Icon
            ref={pinServiceColor}
            class={styles.toggleButton}
            icon={hidden() ? 'lamp_filled' : 'close'}
            aria-label={I18n.format('ChatTips.Title', true)}
            aria-expanded={!hidden()}
            aria-controls={carouselId}
            onClick={() => setAppSettings('chatTips', 'hidden', !hidden())}
          />
        </Portal>
      </Show>
      <Scrollable
        class={classNames(
          styles.scrollable,
          (!IS_TOUCH_SUPPORTED || IS_MOBILE_SAFARI) && 'no-scrollbar'
        )}
      >
        <div class={styles.placeholder} />
        <div ref={carousel} id={carouselId} class={classNames(styles.carousel, folded() && styles.carouselHidden)}>
          {/* All three cards stay mounted and cross-fade in place, the way macOS keeps its
              widget controllers alive and only swaps which view sits in the hierarchy. That is
              what stops the content flashing: each card loads once, when the tips first
              appear, so stepping to it shows finished content instead of rebuilding it. Every
              card is the same fixed size, so they can simply stack.
              It also rules out a whole class of bug — nothing mounts or unmounts on a step, so
              a transition that never finishes (a page that isn't compositing never fires
              `transitionend`) can't leave a dead card on top swallowing clicks. */}
          <div class={styles.stage}>
            <For each={TIPS}>{(Tip, i) => (
              <div
                ref={(slot) => holdWhileWaiting(slot, i)}
                class={classNames(styles.slot, i() === index() && styles.slotActive)}
                style={{'--tip-slide': offsetOf(i())}}
                role="group"
                aria-labelledby={titleIds[i()]}
                inert={Modes.a11y && i() !== index()}
              >
                <TipSlotProvider value={{ready: () => onTipReady(i()), titleId: titleIds[i()], isVisible: shown}}>
                  <Dynamic component={Tip} />
                </TipSlotProvider>
              </div>
            )}</For>
          </div>
          <div class="sr-only" aria-live="polite">{announcement()}</div>
          <div class={styles.nav}>
            <Button
              class={styles.navButton}
              icon="arrow_prev"
              onClick={() => step(-1)}
            >
              {i18n('ChatTips.PreviousTip')}
            </Button>
            <Button
              class={styles.navButton}
              iconAfter="arrow_next"
              onClick={() => step(1)}
            >
              {i18n('ChatTips.NextTip')}
            </Button>
          </div>
        </div>
        <div class={styles.placeholder} />
      </Scrollable>
      {/* Always mounted, centred under the deck, and cross-faded against it — that's how macOS
          handles the same label, and it means toggling animates rather than swapping one
          centred block for another. */}
      <div
        class={classNames(styles.selectChat, hidden() && styles.selectChatShown)}
        aria-hidden={!hidden()}
      >
        <span class={styles.selectChatPill}>{i18n('EmptyPeer.Description')}</span>
      </div>
    </div>
  );
}

/**
 * Marks the mount so a later instance of this module can find and clear it. Deliberately a plain
 * class: the CSS-module one is rehashed every time the stylesheet changes, which is exactly one
 * of the cases this has to survive.
 */
const MOUNT_CLASS = 'chat-tips-mount';

type MountElement = HTMLElement & {disposeChatTips?: () => void};

export function renderChatTips(anchor: HTMLElement) {
  // Find old mounts in the DOM because hot updates can leave them owned by earlier module instances.
  document.querySelectorAll<MountElement>('.' + MOUNT_CLASS).forEach((el) => {
    el.disposeChatTips?.();
    el.remove();
  });

  const container: MountElement = document.createElement('div');
  container.classList.add(MOUNT_CLASS, styles.mount);
  anchor.after(container);

  const page = anchor.closest<HTMLElement>('.page-chats') || document.body;
  container.disposeChatTips = render(() => (
    <SolidJSHotReloadGuardProvider>
      <ChatTips page={page} />
    </SolidJSHotReloadGuardProvider>
  ), container);

  if(import.meta.hot) {
    import.meta.hot.data.anchor = anchor;
  }
}

if(import.meta.hot) {
  import.meta.hot.accept();

  const anchor = import.meta.hot.data.anchor as HTMLElement | undefined;
  if(anchor?.isConnected) {
    renderChatTips(anchor);
  }
}
