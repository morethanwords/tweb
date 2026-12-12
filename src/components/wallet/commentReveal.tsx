/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {batch, createSignal, JSX, onCleanup, onMount} from 'solid-js';
import {farthestCornerDistance, getTimeForDist, UnwrapEasing} from '@components/messageSpoilerOverlay/utils';
import {requestWalletFrame} from '@components/wallet/frameLoop';
import {onAppWindowChange} from '@helpers/appWindow';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import I18n from '@lib/langPack';
import {animateValue} from '@helpers/animateValue';
import {CROSS_FADE_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import {boxAround, boxHeight, boxWidth, centerX, centerY} from '@helpers/dom/boxGeometry';
import getLayoutScale from '@helpers/dom/getLayoutScale';
import liteMode from '@helpers/liteMode';
import clamp from '@helpers/number/clamp';
import classNames from '@helpers/string/classNames';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import noop from '@helpers/noop';
import Modes from '@config/modes';
import styles from '@components/wallet/commentReveal.module.scss';

export type CommentRevealFrom = {x: number, y: number, of: HTMLElement} | 'center';

const EDGE = .7;
const FADE_OUT = 150;
const FADE_IN = 200;
const FADE_OUT_KEYFRAMES = [...CROSS_FADE_KEYFRAMES].reverse();

export const WALLET_COMMENT_CELL_CLASS = styles.cell;

export function commentPressPoint(event: MouseEvent | undefined, of: HTMLElement): CommentRevealFrom {
  if(!event?.detail) return 'center';
  const rect = of.getBoundingClientRect();
  const scale = getLayoutScale(of, rect);
  return {x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale, of};
}

export function createCommentReveal(container: () => HTMLElement) {
  const [text, setText] = createSignal<string>();
  const [from, setFrom] = createSignal<CommentRevealFrom>();
  const [uncovered, setUncovered] = createSignal(false);
  let ink: HTMLElement;

  const keepFocus = () => {
    if(!Modes.a11y) return;
    const element = container(), doc = element.ownerDocument, active = doc.activeElement;
    if(active === doc.body || (active !== element && element.contains(active))) {
      element.focus();
    }
  };

  return {
    text,
    from,
    covered: () => text() === undefined || !uncovered(),
    blowing: () => text() !== undefined && !uncovered(),
    uncover: () => {
      setUncovered(true);
      ink = undefined;
    },
    ink: (element: HTMLElement) => ink = element,
    cover: () => ink,
    open: (value: string, point: CommentRevealFrom) => {
      batch(() => {
        setFrom(point);
        setText(value);
      });
      keepFocus();
    },
    reset: () => batch(() => {
      setText(undefined);
      setFrom(undefined);
      setUncovered(false);
    })
  };
}

export type CommentReveal = ReturnType<typeof createCommentReveal>;

export function WalletCommentCover(props: {
  reveal: CommentReveal,
  class?: string,
  plain?: boolean,
  busy?: boolean,
  onPrepare?: () => void,
  onOpen: (event: MouseEvent) => void,
  children: JSX.Element
}) {
  let prepared = false;
  const prepare = () => {
    if(prepared || !props.onPrepare) return;
    prepared = true;
    props.onPrepare();
  };
  // A touch can be the start of a scroll. Prepare on a touch only when the cover is opened.
  const pointerPrepare = (event: PointerEvent) => event.pointerType !== 'touch' && prepare();
  const enabled = !props.plain;
  const came = props.reveal.blowing;

  return (
    <span
      class={classNames(props.class, came() && styles.over)}
      role={enabled ? 'button' : undefined}
      tabindex={enabled && Modes.a11y && !came() ? 0 : undefined}
      aria-hidden={came() || undefined}
      aria-label={enabled ? I18n.format('Wallet.Card.DecryptComment', true) : undefined}
      aria-busy={props.busy || undefined}
      aria-disabled={props.busy || undefined}
      onPointerEnter={enabled ? pointerPrepare : undefined}
      onPointerDown={enabled ? pointerPrepare : undefined}
      onFocus={enabled ? prepare : undefined}
      onClick={enabled ? props.onOpen : undefined}
      onKeyDown={enabled ? buttonKeyDown : undefined}
    >
      <span ref={props.reveal.ink} class={styles.ink}>{props.children}</span>
    </span>
  );
}

export default function WalletCommentText(props: {
  text: string,
  class?: string,
  from?: CommentRevealFrom,
  cover?: () => HTMLElement,
  onUncovered?: () => void
}) {
  let container: HTMLDivElement, textElement: HTMLDivElement, cover: HTMLElement;
  const from = props.from;
  const [waving, setWaving] = createSignal(false);
  let cancel: () => void, fade: Animation, fadeIn: Animation, unlistenScroll: () => void;

  const uncover = () => {
    cancel = undefined;
    cover = undefined;
    unlistenScroll?.();
    unlistenScroll = undefined;
    setWaving(false);
    props.onUncovered?.();
  };

  const wave = () => {
    const rect = container.getBoundingClientRect();
    const coverRect = cover?.getBoundingClientRect() ?? rect;
    const box = boxAround([rect, coverRect]);
    const of = from !== 'center' && from.of.getBoundingClientRect();
    const ofScale = of && getLayoutScale(from.of, of);
    const x = of ? clamp(of.left + from.x * ofScale, box.left, box.right) : centerX(box);
    const y = of ? clamp(of.top + from.y * ofScale, box.top, box.bottom) : centerY(box);
    const distance = farthestCornerDistance(x - box.left, y - box.top, boxWidth(box), boxHeight(box));

    // * measured on the screen, drawn in the comment's own pixels: a card's bounce scales it meanwhile
    const scale = getLayoutScale(container, rect);
    const circles: [HTMLElement, DOMRect][] = [[container, rect]];
    if(cover) circles.push([cover, coverRect]);
    const center = (element: HTMLElement, box: DOMRect, scrolledX = 0, scrolledY = 0) => {
      element.style.setProperty('--reveal-x', (x - box.left) / scale + scrolledX + 'px');
      element.style.setProperty('--reveal-y', (y - box.top) / scale + scrolledY + 'px');
    };
    for(const [element, box] of circles) center(element, box);

    // * a scroller of the text's own (a long comment's), the cover outside it: scrolled meanwhile, the text moves under
    // * the circle, and its circle goes with it to stay where the cover's is
    const scroller = cover && container.parentElement?.closest<HTMLElement>('.scrollable');
    if(scroller && !scroller.contains(cover)) {
      const {scrollLeft, scrollTop} = scroller;
      const onScroll = () => center(container, rect, scroller.scrollLeft - scrollLeft, scroller.scrollTop - scrollTop);
      scroller.addEventListener('scroll', onScroll, {passive: true});
      unlistenScroll = () => scroller.removeEventListener('scroll', onScroll);
    }

    const setRadius = (radius: number) => {
      for(const [element] of circles) {
        element.style.setProperty('--reveal-inner', radius * EDGE / scale + 'px');
        element.style.setProperty('--reveal-outer', radius / scale + 'px');
      }
    };
    setRadius(0);
    setWaving(true);
    cover?.classList.add(styles.isBlown);
    // * on the frames of the window the app is in (Document PiP)
    cancel = animateValue(0, distance / EDGE, getTimeForDist(distance, false), setRadius, {
      easing: UnwrapEasing,
      onEnd: uncover,
      requestFrame: requestWalletFrame
    });
  };

  onMount(() => {
    if(!from || !liteMode.isAvailable('animations')) {
      if(from) props.onUncovered?.();
      return;
    }

    // * the app moved to another window (Document PiP) mid-way: the frames of the one it left may not come, so it
    // * ends here, the text open and the cover gone
    onCleanup(onAppWindowChange(() => {
      if(cancel) {
        cancel();
        uncover();
      }

      fadeIn?.finish();
      fade?.finish();
    }));

    cover = props.cover?.();
    if(liteMode.isAvailable('motion')) {
      wave();
      return;
    }

    fadeIn = textElement.animate(CROSS_FADE_KEYFRAMES, {duration: FADE_IN, easing: 'ease-out'});
    fadeIn.finished.then(() => {
      fadeIn = undefined;
    }, noop);
    if(!cover) {
      props.onUncovered?.();
      return;
    }

    fade = cover.animate(FADE_OUT_KEYFRAMES, {duration: FADE_OUT, easing: 'ease-in', fill: 'forwards'});
    fade.finished.then(() => {
      fade = cover = undefined;
      props.onUncovered?.();
    }, noop);
  });

  onCleanup(() => {
    cancel?.();
    unlistenScroll?.();
    fade?.cancel();
    cover?.classList.remove(styles.isBlown);
  });

  return (
    <div ref={container} class={classNames(waving() && styles.isWaving, props.class)}>
      <div ref={textElement} class={styles.text} dir="auto">{wrapEmojiText(props.text)}</div>
    </div>
  );
}
