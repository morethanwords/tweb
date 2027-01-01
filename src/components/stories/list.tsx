import {JSX, createSignal, For, createEffect, Accessor, onMount, createMemo, splitProps, on, Show, onCleanup, batch} from 'solid-js';
import Scrollable from '@components/scrollable2';
import styles from '@components/stories/list.module.scss';
import mediaSizes from '@helpers/mediaSizes';
import rootScope from '@lib/rootScope';
import {fastSmoothScrollToStart} from '@helpers/fastSmoothScroll';
import cancelEvent from '@helpers/dom/cancelEvent';
import {AvatarNew} from '@components/avatarNew';
import I18n, {i18n} from '@lib/langPack';
import createContextMenu from '@helpers/dom/createContextMenu';
import findUpClassName from '@helpers/dom/findUpClassName';
import {StoriesProvider, useStories} from '@components/stories/store';
import {toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import removeStoriesFromRecent from '@components/stories/removeFromRecent';
import {createStoriesNotifyMuteButtons} from '@components/stories/notifyMute';
import {ChatType} from '@components/chat/chatType';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {useCollapsable} from '@hooks/useCollapsable';
import createMiddleware from '@helpers/solid/createMiddleware';
import ListenerSetter from '@helpers/listenerSetter';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import showStoriesStealthModePopup from '@components/popups/storiesStealthMode';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import Modes from '@config/modes';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import createStyleRule from '@helpers/dom/createStyleRule';

const TEST_COUNT = 0;
const ITEM_MARGIN = 0;
const ITEM_WIDTH = 74 + ITEM_MARGIN * 2;
const ITEM_AVATAR_SIZE = 54;
const STACKED_LENGTH = 3;
const SMALL_SIDEBAR_WIDTH = 348;

function _StoriesList(props: {
  foldInto: HTMLElement,
  setScrolledOn: HTMLElement,
  getScrollable: () => HTMLElement,
  listenWheelOn: HTMLElement,
  archive?: boolean,
  offsetX?: number,
  resizeCallback?: (callback: () => void) => void,
  onExpand?: () => void
}) {
  const [stories, actions] = useStories();
  type PeerStories = typeof stories['peers'][0];
  const [viewerPeer, setViewerPeer] = createSignal<PeerStories>();
  const [containerRect, setContainerRect] = createSignal<DOMRect>();
  const [hasTransition, setHasTransition] = createSignal(true);

  const maxStackedItems = createMemo(() =>
    (containerRect()?.width ?? 0) > SMALL_SIDEBAR_WIDTH ? STACKED_LENGTH : 1
  );

  const peers = createMemo(() => {
    const peers = stories.peers;
    if(TEST_COUNT) {
      return peers.slice(0, TEST_COUNT);
    }
    return peers;
  });

  let toRect: DOMRect, fromRect: DOMRect;
  const myIndex = createMemo(() => peers().findIndex((peer) => peer.peerId === rootScope.myId));
  const spaceEvenly = createMemo(() => {
    const rect = containerRect();
    if(rect && rect.width > (peers().length * ITEM_WIDTH)) {
      return (rect.width - (peers().length * ITEM_WIDTH)) / (peers().length + 1);
    }

    return 0;
  });
  const items = new WeakMap<PeerStories, HTMLDivElement>();
  const itemsTarget = new WeakMap<HTMLDivElement, PeerStories>();

  const onContainerClick = (e: MouseEvent) => {
    unfold(e);
    props.onExpand?.();
  };

  createEffect(() => {
    const peer = viewerPeer();
    if(!peer) {
      return;
    }

    const onExit = () => {
      setViewerPeer(undefined);
      actions.setStartPeer();
    };

    const target = createMemo(() => {
      const item = items.get(stories.peer);
      return item?.querySelector('.avatar') ?? undefined;
    });

    hotReloadGuard.createStoriesViewer({onExit, target: () => target()!});
  });

  const onItemClick = (peer: PeerStories, e?: MouseEvent) => {
    if(progress() !== STATE_UNFOLDED && e) {
      return onContainerClick(e);
    }

    actions.resetIndexes();
    actions.setStartPeer(peer);
    actions.set({peer});
    setViewerPeer(peer);
  };

  const foldedLength = createMemo(() => Math.min(maxStackedItems(), peers().length - (myIndex() !== -1 ? 1 : 0)));
  const indexes = createMemo(() => {
    return {
      min: myIndex() === 0 && peers().length > 1 ? 1 : 0,
      max: myIndex() === 0 ? foldedLength() : foldedLength() - 1
    };
  });

  const isItemOut = (index: number, _indexes: ReturnType<typeof indexes> = indexes()) => {
    const {min: minIndex, max: maxIndex} = _indexes;
    return index < minIndex || index > maxIndex;
  };

  const Item = (peer: PeerStories, idx: Accessor<number>) => {
    const onClick = onItemClick.bind(null, peer);

    const calculateMovement = createMemo(() => {
      const rect = containerRect();
      if(!rect) {
        return;
      }
      const value = progress();
      const index = idx();
      const marginEvenly = spaceEvenly();
      const containerPadding = marginEvenly ? 0 : CONTAINER_PADDING;

      const _indexes = indexes();
      const isOut = isItemOut(index, _indexes);
      const fromLeft = fromRect.left + containerPadding;
      const left = fromLeft + index * ITEM_WIDTH + marginEvenly * (index + 1);
      const realLeft = rect.left + containerPadding + index * ITEM_WIDTH + marginEvenly * (index + 1);
      if(realLeft > rect.right) {
        return;
      }

      const cssProperties: JSX.CSSProperties = {};
      if(isOut) {
        cssProperties['z-index'] = 100 - index;
      } else {
        cssProperties['z-index'] = 100 + foldedLength() + 1 - index;
      }

      const desiredX = toRect.right + (props.offsetX || 0);
      const indexOffsetX = isOut ? 0 : (_indexes.max - index) * 16;
      let distanceX = desiredX - left + 5 - indexOffsetX;

      let _scale: number;
      if(isOut) {
        cssProperties['transform-origin'] = 'center 43.75%';
        distanceX += 8 * (index < _indexes.min ? 1 : -1);
        _scale = 0.2;
      } else {
        _scale = 26.67 / 48;
      }

      const translateX = distanceX * value;
      const translate = `translateX(calc(${translateX}px * var(--reflect)))`;
      const scaleValue = 1 - (value * (1 - _scale));
      const scale = `scale(${scaleValue})`;
      cssProperties.transform = `${translate} ${scale}`;
      return {
        isOut,
        isLastIn: !isOut && index === _indexes.max,
        cssProperties
      };
    });

    const avatar = AvatarNew({
      peerId: peer.peerId,
      size: ITEM_AVATAR_SIZE,
      props: {
        onClick
      },
      isDialog: false,
      withStories: true,
      isStoryFolded: shouldStoriesSegmentsBeFolded,
      forceRound: true
    });

    const isMyStory = peer.peerId === rootScope.myId;

    const [ariaLabel, setAriaLabel] = createSignal(I18n.format('OpenStory', true));
    if(isMyStory) {
      setAriaLabel(`${I18n.format('OpenStory', true)}, ${I18n.format('MyStory', true)}`);
    } else {
      wrapPeerTitle({peerId: peer.peerId, onlyFirstName: true}).then((el) => {
        setAriaLabel(`${I18n.format('OpenStory', true)}, ${el.textContent}`);
      });
    }

    const ret = (
      <div
        ref={(el) => (items.set(peer, el), itemsTarget.set(el, peer))}
        class={styles.ListItem}
        classList={{
          [styles.isRead]: !isMyStory && !!peer.maxReadId && peer.maxReadId >= peer.stories[peer.stories.length - 1].id,
          [styles.isMasked]: (() => {
            const movement = calculateMovement();
            return movement && !movement.isOut && !movement.isLastIn;
          })(),
          [styles.isStacked]: folded() && !isTransition() && !calculateMovement()?.isOut
        }}
        role="button"
        tabindex={Modes.a11y ? 0 : undefined}
        aria-label={ariaLabel()}
        onKeyDown={buttonKeyDown}
        onClick={onClick}
        style={{
          ...calculateMovement()?.cssProperties,
          transition: hasTransition() ? undefined : 'none'
        }}
      >
        {avatar.element}
        <div class={styles.ListItemName}>
          {isMyStory ? i18n('MyStory') : <PeerTitleTsx peerId={peer.peerId} onlyFirstName />}
        </div>
      </div>
    );

    return (
      <Show when={/* isTransition() ||  */calculateMovement() || !folded()}>
        {ret}
      </Show>
    );
  };

  const MOVE_Y = -69, CONTAINER_PADDING = 6, CONTAINER_HEIGHT = 92;
  // * MOVE_Y lands a folded avatar FOLD_TARGET_Y above the top of the list, the middle of a 3.5rem row it stands under; a
  // * target whose middle sits elsewhere in the row shifts it
  const FOLD_TARGET_Y = 28;
  const [foldShift, setFoldShift] = createSignal(0);
  let scrolling = false;
  // * given to the boxes that move with it alone (_leftSidebar.scss): set on the list's container, it
  // * restyled the whole chat list in every frame of the fold
  let scrolledRule: ReturnType<typeof createStyleRule>, scrolledClassName: string;
  onCleanup(() => {
    scrolledRule?.remove();
    scrolledClassName && props.setScrolledOn.classList.remove(scrolledClassName);
  });

  const calculateMovement = (): JSX.CSSProperties => {
    const value = progress();

    const scrollableX = !scrolling ? getMenuScrollable() : undefined;
    if(scrollableX?.scrollLeft) {
      scrolling = true;
      fastSmoothScrollToStart(scrollableX, 'x').then(() => {
        scrolling = false;
      });
    }

    const translateY = value * (MOVE_Y + foldShift());
    const translate = `translateY(${translateY}px)`;
    if(!scrolledRule) {
      const className = scrolledClassName = 'stories-scrolled-' + Math.random().toString(36).slice(2);
      props.setScrolledOn.classList.add(className);
      scrolledRule = createStyleRule(props.setScrolledOn, `.${className} .connection-status-bottom, .${className} .sidebar-content`);
    }

    scrolledRule.set('--stories-scrolled', (value * CONTAINER_HEIGHT) + 'px');

    return {
      'transform': translate,
      '--progress': value
    };
  };

  createEffect(
    on(
      () => peers().length,
      (length) => {
        if(!length) {
          fold();
        }
      },
      {defer: true}
    )
  );

  const getMenuScrollable = () => container.firstElementChild as HTMLElement;

  createEffect(() => {
    if(folded() || isTransition()) {
      const onWheel = cancelEvent;
      const scrollableX = getMenuScrollable();
      subscribeOn(scrollableX)('wheel', onWheel, {capture: true});
    }
  });

  createEffect(() => {
    if(isTransition()) {
      return;
    }

    actions.toggleSorting('list', !folded());
  });

  // * every rect is read before the signals are set: what they set off writes styles
  const onResize = () => {
    const parent = props.foldInto.parentElement;
    const grandParent = parent?.parentElement;
    if(!parent || !grandParent) return;
    toRect = props.foldInto.getBoundingClientRect();
    fromRect = parent.getBoundingClientRect();
    const rect = grandParent.getBoundingClientRect();
    const row = props.foldInto.closest<HTMLElement>('.sidebar-header') ?? grandParent;
    const shift = FOLD_TARGET_Y - (row.getBoundingClientRect().bottom - (toRect.top + toRect.height / 2));
    batch(() => {
      setFoldShift(shift);
      setContainerRect(rect);
    });
  };
  subscribeOn(mediaSizes)('resize', onResize);
  onResize();
  props.resizeCallback?.(onResize);

  let container!: HTMLDivElement;

  onMount(() => {
    const listenerSetter = new ListenerSetter();
    let timeoutId: number;
    listenerSetter.add(rootScope)('resizing_left_sidebar', () => {
      onResize();
      window.clearTimeout(timeoutId);
      setHasTransition(false);
      timeoutId = self.setTimeout(() => {
        setHasTransition(true);
      }, 100);
    });
    onCleanup(() => {
      listenerSetter.removeAll();
    })
  });

  const {folded, unfold, fold, isTransition, progress, STATE_UNFOLDED} = useCollapsable({
    scrollable: props.getScrollable,
    container: () => container,
    listenWheelOn: props.listenWheelOn,
    shouldIgnore: () => !peers().length,
    disableHoverWhenFolded: true
  });

  // * declared before `r`: creating it maps `peers()` through `Item` right away, so a list
  // * that already has its peers (a provider constructed with them) would read this memo
  // * before initialization
  const shouldStoriesSegmentsBeFolded = createMemo(() => progress() !== STATE_UNFOLDED);

  const r = (
    <div
      ref={container}
      class={styles.ListContainer}
      style={calculateMovement()}
    >
      <Scrollable axis="x">
        <div
          class={styles.List}
          classList={{
            [styles['space-evenly']]: !!spaceEvenly()
          }}
        >
          <For each={peers()}>{Item}</For>
        </div>
      </Scrollable>
    </div>
  );

  onMount(() => {
    const toggleHidden = async(hidden: boolean) => {
      if(!peer) return;
      const {peerId} = peer;
      rootScope.managers.appStoriesManager.toggleStoriesHidden(peerId, hidden);

      toastNew({
        langPackKey: hidden ? 'StoriesMovedToContacts' : 'StoriesMovedToDialogs',
        langPackArguments: [await wrapPeerTitle({peerId})]
      });
    };

    let peer: PeerStories | undefined, isSelf = false, isBroadcast = false, removal: 'hide' | 'remove' | undefined;
    const openChat = () => {
      if(!peer) return;
      hotReloadGuard.appImManager.setInnerPeer({
        peerId: peer.peerId,
        type: ChatType.Chat
      });
    };

    createContextMenu({
      buttons: [{
        icon: 'stories',
        text: 'SavedStories',
        onClick: () => {
          hotReloadGuard.appSidebarLeft.createTab(hotReloadGuard.tabs.AppMyStoriesTab).open(hotReloadGuard.tabs.AppMyStoriesTab.getInitArgs());
        },
        verify: () => isSelf
      }, {
        icon: 'archive',
        text: 'ArchivedStories',
        onClick: () => {
          hotReloadGuard.appSidebarLeft.createTab(hotReloadGuard.tabs.AppMyStoriesTab).open({...hotReloadGuard.tabs.AppMyStoriesTab.getInitArgs(), isArchive: true});
        },
        verify: () => isSelf
      }, {
        icon: 'message',
        text: 'SendMessage',
        onClick: openChat,
        verify: () => !!peer && !isSelf && peer.peerId.isUser()
      }, {
        icon: 'user',
        text: 'VoiceChat.OpenProfile',
        onClick: () => peer && hotReloadGuard.showPeerProfilePopup({peerId: peer.peerId}),
        verify: () => !!peer && !isSelf && peer.peerId.isUser()
      }, {
        icon: 'channel',
        text: 'OpenChannel2',
        onClick: openChat,
        verify: () => isBroadcast
      }, {
        icon: 'newgroup',
        text: 'OpenGroup2',
        onClick: openChat,
        verify: () => !!peer && !peer.peerId.isUser() && !isBroadcast
      }, ...createStoriesNotifyMuteButtons(() => peer!.peerId, () => !!peer && !isSelf), {
        icon: 'eyecross',
        text: 'Stories.StealthMode.View',
        verify: () => !!peer && !isSelf && peer.peerId.isUser(),
        onClick: () => {
          if(!peer) return;
          const {peerId} = peer;
          showStoriesStealthModePopup({
            onActivate: () => {
              const peer = peers().find((p) => p.peerId === peerId);
              if(!peer) {
                return;
              }

              onItemClick(peer);
            }
          });
        }
      }, {
        icon: 'archive',
        text: 'ArchivePeerStories',
        onClick: () => toggleHidden(true),
        verify: () => !isSelf && !props.archive && removal === 'hide'
      }, {
        icon: 'delete',
        text: 'StoriesRemoveFromRecent',
        onClick: () => peer && removeStoriesFromRecent(peer.peerId),
        verify: () => !isSelf && !props.archive && removal === 'remove'
      }, {
        icon: 'unarchive',
        text: 'UnarchiveStories',
        onClick: () => toggleHidden(false),
        verify: () => !isSelf && !!props.archive
      }],
      listenTo: container,
      middleware: createMiddleware().get(),
      findElement: (e) => {
        return (!folded() ? findUpClassName(e.target, styles.ListItem) : undefined)!;
      },
      onOpen: async(e, target) => {
        peer = itemsTarget.get(target as HTMLDivElement);
        if(!peer) return false;
        isSelf = peer.peerId === rootScope.myId;
        [removal, isBroadcast] = await Promise.all([
          rootScope.managers.appStoriesManager.getPeerStoriesRemoval(peer.peerId),
          rootScope.managers.appPeersManager.isBroadcast(peer.peerId)
        ]);
      },
      onClose: () => {
        peer = undefined;
      }
    });
  });

  return (
    <>
      {stories.ready && r}
    </>
  );
}

export default function StoriesList(props: Parameters<typeof StoriesProvider>[0] & Parameters<typeof _StoriesList>[0]) {
  const [, rest] = splitProps(props, ['foldInto', 'getScrollable', 'listenWheelOn', 'setScrolledOn', 'offsetX', 'resizeCallback']);
  return (
    <StoriesProvider {...rest}>
      <_StoriesList {...props} />
    </StoriesProvider>
  );
}
