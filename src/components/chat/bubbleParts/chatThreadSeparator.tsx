import {Accessor, batch, createEffect, createMemo, createRoot, createSignal, onCleanup, Ref} from 'solid-js';
import {createStore, SetStoreFunction} from 'solid-js/store';
import {Portal} from 'solid-js/web';
import clamp from '@helpers/number/clamp';
import {attachClickEvent, isKeyboardClick, isTouchPress} from '@helpers/dom/clickEvent';
import throttleWith from '@helpers/schedulers/throttleWith';
import {attachHotClassName} from '@helpers/solid/classname';
import type CustomEmojiElement from '@lib/customEmoji/element';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import A11yButton from '@components/a11yButton';
import {IconTsx} from '@components/iconTsx';
import type ChatBubbles from '@components/chat/bubbles';
import styles from '@components/chat/bubbleParts/chatThreadSeparator.module.scss';

if(import.meta.hot) import.meta.hot.accept();


const PADDING = 2;
const SEPARATOR_HEIGHT = 30; // it's actually 29, but let's have it rounded up)
const SEPARATOR_ROOT_MARGIN_TOP = 2 * PADDING + 2 * SEPARATOR_HEIGHT;
const ROOT_MARGIN_BOTTOM = 1e6;

export type SeparatorIntersectorRoot = ReturnType<typeof createIntersectorRoot> | undefined;

type ElementState = {
  floating?: boolean;
  hidden?: boolean;
  nextIntersectionRatio?: number;
};

type ElementMapValue = {
  getIndex: Accessor<number>;
  /** How much of it is in sight under the floating one */
  ratio: number;
  signal: [ElementState, SetStoreFunction<ElementState>];
};

const getThreshold = () => new Array(SEPARATOR_HEIGHT + 1).fill(0).map((_, idx) => idx / SEPARATOR_HEIGHT);

const createIntersectorRoot = (rootElement: HTMLElement, initialTopOffset: number) => createRoot((dispose) => {
  const map = new Map<HTMLElement, ElementMapValue>();
  let topOffset = initialTopOffset;

  const onEntries = (entries: IntersectionObserverEntry[]) => {
    batch(() => {
      for(const {target, rootBounds, boundingClientRect: {bottom}, intersectionRatio} of entries) {
        const value = map.get(target as HTMLElement);
        if(!value || !rootBounds) continue;
        value.signal[1]({floating: bottom < rootBounds.top});
        value.ratio = bottom < rootBounds.bottom ? intersectionRatio : 1;
      }

      giveWay();
    });
  };

  // each separator as the next one has it: that one can also be gone from the list
  const giveWay = () => batch(() => {
    const sorted = Array.from(map.values()).sort((a, b) => a.getIndex() - b.getIndex());
    sorted.forEach(({signal: [, setState]}, i) => {
      const next = sorted[i + 1];
      setState({hidden: !!next?.signal[0].floating, nextIntersectionRatio: next?.ratio ?? 1});
    });
  });
  const giveWayOnce = throttleWith(queueMicrotask, giveWay);

  const createObserver = () => new IntersectionObserver(onEntries, {
    root: rootElement,
    // without an end below: one that a jump takes over the whole screen would not be reported
    rootMargin: `-${topOffset + SEPARATOR_ROOT_MARGIN_TOP}px 0px ${ROOT_MARGIN_BOTTOM}px 0px`,
    threshold: getThreshold()
  });

  let observer = createObserver();

  let cleaned = false;

  onCleanup(() => {
    cleaned = true;
    observer.disconnect();
  });

  return {
    /** `getIndex` is read when the order matters: the place of every message in the list changes with each one added or cut. */
    observe(element: HTMLElement, getIndex: Accessor<number>) {
      setTimeout(() => {
        if(!cleaned) observer.observe(element);
      }, 0);

      const [state, setState] = createStore<ElementState>({floating: false, hidden: false});
      map.set(element, {
        getIndex,
        ratio: 1,
        signal: [state, setState]
      });

      return state;
    },
    unobserve(element: HTMLElement) {
      observer.unobserve(element);
      map.delete(element);
      giveWayOnce();
    },
    setTopOffset(value: number) {
      if(value === topOffset) return;

      topOffset = value;
      observer.disconnect();
      observer = createObserver();
      map.forEach((_, element) => observer.observe(element));
    },
    count: 0,
    dispose
  };
});


type UseIntersectorArgs = {
  bubbles: ChatBubbles;
  element: Accessor<HTMLElement | undefined>;
  index: Accessor<number>;
}

function useIntersector({bubbles, element, index}: UseIntersectorArgs) {
  const root = bubbles.separatorIntersectorRoot ??= createIntersectorRoot(
    bubbles.scrollable.container,
    bubbles.chat.chatPaddingTop[0]()
  );
  root.count++;

  onCleanup(() => {
    root.count--;
    if(root.count <= 0) {
      root.dispose();
      bubbles.separatorIntersectorRoot = undefined;
    }
  });

  return createMemo((): ElementState => {
    const el = element();
    if(!el) return {};

    const state = root.observe(el, index);
    onCleanup(() => root.unobserve(el));

    return state;
  });
}

type Props = {
  bubbles: ChatBubbles;
  peerId: PeerId;
  threadId?: number;
  targetPeerId: PeerId;
  targetThreadId?: number;
  targetMonoforumThreadId?: PeerId;
  index: number;
};

const ChatThreadSeparator = defineSolidElement({
  name: 'chat-thread-separator',
  component: (props: PassedProps<Props>) => {
    const {appImManager, PeerTitleTsx} = useHotReloadGuard();
    attachHotClassName(props.element, styles.Container);

    let scaledEl!: HTMLElement;

    const [serviceMsg, setServiceMsg] = createSignal<HTMLElement>();

    const state = useIntersector({
      bubbles: props.bubbles,
      element: serviceMsg,
      index: () => props.index
    });

    const onClick = (event: MouseEvent) => {
      // As on Android, a tap selects the message under the label; a mouse opens the topic, as in Desktop.
      if(event.defaultPrevented || (props.bubbles.chat.selection?.isSelecting && isTouchPress() && !isKeyboardClick(event))) return;
      event.stopPropagation();
      appImManager.setInnerPeer({
        peerId: props.targetPeerId,
        monoforumThreadId: props.targetMonoforumThreadId,
        threadId: props.targetThreadId
      });
    };

    const scale = createMemo(() => clamp((state().nextIntersectionRatio ?? 1), 0, 1));

    const isScaling = createMemo(() => scale() < 1);

    createEffect(() => {
      if(!isScaling() || !scaledEl) return;

      const emojiElements = Array.from(scaledEl.querySelectorAll<CustomEmojiElement>('custom-emoji-element'))
      .filter(emojiElement => !emojiElement?.paused);

      emojiElements.forEach((emojiElement) => {
        emojiElement.pause();
      });

      onCleanup(() => {
        emojiElements.forEach((emojiElement) => {
          emojiElement.play();
        });
      });
    });

    const InnerPeerTitle = (thisProps: {ref?: Ref<HTMLElement>}) => {
      return (
        <PeerTitleTsx
          ref={thisProps.ref}
          class={styles.PeerTitle}
          peerId={props.peerId}
          threadId={props.threadId}
          withIcons={!!props.threadId}
        />
      );
    };

    return (
      <>
        <A11yButton
          ref={(element) => {
            setServiceMsg(element);
            onCleanup(attachClickEvent(element, onClick));
          }}
          role="button"
          class={styles.ServiceMsg}
          classList={{
            [styles.hidden]: state().floating
          }}
        >
          <InnerPeerTitle />
          <IconTsx icon='arrowhead' class={styles.ArrowIcon} />
        </A11yButton>

        <Portal mount={props.bubbles.floatingSeparatorsContainer}>
          <A11yButton
            role="button"
            class={styles.ServiceMsg}
            classList={{
              [styles.hidden]: !state().floating || state().hidden,
              [styles.floating]: true
            }}
            style={{
              '--top': `${props.bubbles.chat.chatPaddingTop[0]() + SEPARATOR_HEIGHT + 2 * PADDING}px`,
              '--scale': scale()
            }}
            ref={(element) => onCleanup(attachClickEvent(element, onClick))}
          >
            <InnerPeerTitle ref={scaledEl} />
            <IconTsx icon='arrowhead' class={styles.ArrowIcon} />
          </A11yButton>
        </Portal>

        <div class={`${styles.Separator} ${styles.SeparatorLeft}`} classList={{
          [styles.center]: state().floating
        }} />
        <div class={`${styles.Separator} ${styles.SeparatorRight}`} classList={{
          [styles.center]: state().floating
        }} />
      </>
    );
  }
});

export default ChatThreadSeparator;
