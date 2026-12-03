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

/**
 * Where its cover was pressed, from the corner of what holds the comment, in its own pixels (it may move as the comment
 * opens: a message making room for it, a card's bounce scaling it), or its middle (a key, a retry, the comment opening
 * by itself)
 */
export type CommentRevealFrom = {x: number, y: number, of: HTMLElement} | 'center';

/** the soft edge of the opening circle: its inner part is open, the rest of its radius fades (the dust's reveal) */
const EDGE = .7;
/** with reduced animations the cover fades out and the text in where they stand, ms */
const FADE_OUT = 150;
const FADE_IN = 200;
const FADE_OUT_KEYFRAMES = [...CROSS_FADE_KEYFRAMES].reverse();

/** the comment and its cover in one cell: the cover stays over the text till it is blown away */
export const WALLET_COMMENT_CELL_CLASS = styles.cell;

/** where a click on a cover was in `of`: its point, or its middle for a keyboard's or a script's click (detail 0) */
export function commentPressPoint(event: MouseEvent | undefined, of: HTMLElement): CommentRevealFrom {
  if(!event?.detail) return 'center';
  const rect = of.getBoundingClientRect();
  const scale = getLayoutScale(of, rect);
  return {x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale, of};
}

/**
 * What a covered comment shows: its cover till the text comes (`open`), then the text opening from where the cover was
 * pressed (`from`), the cover blown away over it till it is gone (`uncover`). A keyboard's focus, left on the cover's
 * button, moves to the comment's box (focusable with the a11y layer)
 */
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
    /** the text came and the cover is still over it, blown away */
    blowing: () => text() !== undefined && !uncovered(),
    // * the cover is gone: nothing of it is held on to (its dust's nodes)
    uncover: () => {
      setUncovered(true);
      ink = undefined;
    },
    /** the ref of the cover's dust (WalletCommentCover), and the element it gave */
    ink: (element: HTMLElement) => ink = element,
    cover: () => ink,
    open: (value: string, point: CommentRevealFrom) => {
      batch(() => {
        setFrom(point);
        setText(value);
      });
      keepFocus();
    },
    /** covered again: another comment */
    reset: () => batch(() => {
      setText(undefined);
      setFrom(undefined);
      setUncovered(false);
    })
  };
}

export type CommentReveal = ReturnType<typeof createCommentReveal>;

/**
 * A covered comment's cover: a button that opens it (`onOpen`), getting what opening it needs ready once, as a mouse
 * or a pen comes over it or presses it, or it takes the focus (`onPrepare`) — not on a finger's touch, which may be a
 * scroll going past: its tap opens it. Once the text came it stays over the text, the room the text's, out of the
 * keyboard's and assistive technology's way, till its dust (`reveal.ink`) is blown away
 */
export function WalletCommentCover(props: {
  reveal: CommentReveal,
  class?: string,
  /** nothing can open it yet (the wallet is not released): it is no button, its look aside */
  plain?: boolean,
  /** opening it is under way */
  busy?: boolean,
  /** read as it is needed: none while there is nothing to get ready */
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
  const pointerPrepare = (event: PointerEvent) => event.pointerType !== 'touch' && prepare();
  // * read once, as it is made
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

/**
 * The text of a transfer's comment, selectable. One that opens from under its cover (`from`) opens as a message's
 * spoiler does: a circle grows from where the cover was pressed, blowing the cover's dust away and showing the text in
 * it, and the cover goes once the circle has passed it all (`onUncovered`). The cover is not swapped for dust of the
 * text's shape first: it keeps its own till the circle takes it. With reduced animations the text fades in over the
 * cover fading out; without any it is just there.
 */
export default function WalletCommentText(props: {
  text: string,
  class?: string,
  /** it opens now, from there; without it the text is just there */
  from?: CommentRevealFrom,
  /** the cover's dust over the text (WalletCommentCover's), blown away as it opens */
  cover?: () => HTMLElement,
  /** the cover is gone: it can be taken away */
  onUncovered?: () => void
}) {
  let container: HTMLDivElement, textElement: HTMLDivElement, cover: HTMLElement;
  // * it opens once, as it comes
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
    // * read once, as the text came: the circle grows from the press, inside what the text and the cover take, to
    // * their farthest corner. Each of the two is masked by it in its own box
    const rect = container.getBoundingClientRect();
    const coverRect = cover?.getBoundingClientRect() ?? rect;
    const box = boxAround([rect, coverRect]);
    // * the press, in the pixels of what holds the comment, on the screen as that is now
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

  // * gone before the cover (another comment came): the cover stays whole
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
