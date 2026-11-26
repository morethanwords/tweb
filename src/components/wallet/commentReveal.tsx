/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {batch, createSignal, onCleanup, onMount, Show} from 'solid-js';
import {farthestCornerDistance, getTimeForDist, UnwrapEasing} from '@components/messageSpoilerOverlay/utils';
import {requestWalletFrame} from '@components/wallet/frameLoop';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {createBluffTextSpoiler} from '@lib/richTextProcessor/wrapRichText';
import {animateValue} from '@helpers/animateValue';
import {CROSS_FADE_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import liteMode from '@helpers/liteMode';
import clamp from '@helpers/number/clamp';
import classNames from '@helpers/string/classNames';
import {IS_FIREFOX} from '@environment/userAgent';
import Modes from '@config/modes';
import styles from '@components/wallet/commentReveal.module.scss';

/** the point of the page its cover was pressed at, or its middle (a key, a retry, the comment opening by itself) */
export type CommentRevealFrom = {x: number, y: number} | 'center';

/** how long the dust that takes the cover's place may take to show before the text opens anyway, ms */
const DUST_WAIT = 400;
/** the soft edge of the opening circle: its inner part is open, the rest of its radius fades (the dust's reveal) */
const EDGE = .7;
/** with reduced animations the dust fades out and the text in where they stand, ms */
const FADE_OUT = 150;
const FADE_IN = 200;
const FADE_OUT_KEYFRAMES = [...CROSS_FADE_KEYFRAMES].reverse();

/** the comment and its cover in one cell: the cover stays over the text till the text's dust takes its place */
export const WALLET_COMMENT_CELL_CLASS = styles.cell;

/** where a click on a cover was: its point, or its middle for a keyboard's or a script's click (detail 0) */
export function commentPressPoint(event?: MouseEvent): CommentRevealFrom {
  return event?.detail ? {x: event.clientX, y: event.clientY} : 'center';
}

/**
 * What a covered comment shows: its cover till the text comes (`open`), then the text opening from where the cover was
 * pressed (`from`), the cover kept over it till the text's dust is in its place (`uncover`). A keyboard's focus, left
 * on the cover's button as it goes, moves to the comment's box (focusable with the a11y layer)
 */
export function createCommentReveal(container: () => HTMLElement) {
  const [text, setText] = createSignal<string>();
  const [from, setFrom] = createSignal<CommentRevealFrom>();
  const [uncovered, setUncovered] = createSignal(false);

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
    uncover: () => setUncovered(true),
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

/**
 * The text of a transfer's comment, selectable. One that opens from under its spoiler (`from`) opens as a message's
 * spoiler does: the dust takes the shape of the text, the cover goes (`onCovered`), and the dust is blown away in a
 * circle growing from where the cover was pressed, the text showing in it. With reduced animations the text fades in
 * over the dust fading out; without any it is just there.
 */
export default function WalletCommentText(props: {
  text: string,
  class?: string,
  /** the dust's colour: the cover's (wrapCommentCover) */
  textColor?: string,
  /** it opens now, from there; without it the text is just there */
  from?: CommentRevealFrom,
  /** the dust has taken its cover's place: the cover can go */
  onCovered?: () => void
}) {
  let container: HTMLDivElement, textElement: HTMLDivElement;
  // * it opens once, as it comes
  const from = props.from;
  const animated = !!from && liteMode.isAvailable('animations');
  // * Firefox draws no dust for text (wrapRichText): its cover is the letters, the text opens without
  const dust = animated && !IS_FIREFOX ? createDust(props.text, props.textColor) : undefined;
  // * covered: the text waits for its dust; waving: the circle grows
  const [phase, setPhase] = createSignal<'covered' | 'waving'>(animated ? 'covered' : undefined);
  const [dusty, setDusty] = createSignal(!!dust);
  let cancel: () => void, cancelFrame: () => void, timeout: number, observer: MutationObserver;

  const stopWaiting = () => {
    clearTimeout(timeout);
    observer?.disconnect();
    cancelFrame?.();
  };

  const settle = () => {
    cancel = undefined;
    setPhase();
    setDusty(false);
  };

  const open = () => {
    stopWaiting();
    if(phase() !== 'covered') return;
    props.onCovered?.();

    if(!liteMode.isAvailable('motion')) {
      setPhase();
      textElement.animate(CROSS_FADE_KEYFRAMES, {duration: FADE_IN, easing: 'ease-out'});
      const fade = dust?.layer.animate(FADE_OUT_KEYFRAMES, {duration: FADE_OUT, easing: 'ease-in', fill: 'forwards'});
      fade?.finished.then(() => setDusty(false), () => {});
      return;
    }

    // * read once, the cover gone: the circle grows from the press, kept inside the text, to its farthest corner
    const rect = container.getBoundingClientRect();
    const point = from === 'center' ? {x: rect.width / 2, y: rect.height / 2} : {
      x: clamp(from.x - rect.left, 0, rect.width),
      y: clamp(from.y - rect.top, 0, rect.height)
    };
    const distance = farthestCornerDistance(point.x, point.y, rect.width, rect.height);

    container.style.setProperty('--reveal-x', point.x + 'px');
    container.style.setProperty('--reveal-y', point.y + 'px');
    const setRadius = (radius: number) => {
      container.style.setProperty('--reveal-inner', radius * EDGE + 'px');
      container.style.setProperty('--reveal-outer', radius + 'px');
    };
    setRadius(0);
    setPhase('waving');
    // * on the frames of the window the app is in (Document PiP)
    cancel = animateValue(0, distance / EDGE, getTimeForDist(distance, false), setRadius, {
      easing: UnwrapEasing,
      onEnd: settle,
      requestFrame: requestWalletFrame
    });
  };

  onMount(() => {
    if(!animated) {
      props.onCovered?.();
      return;
    }

    if(!dust) {
      open();
      return;
    }

    // * the text opens once its dust is drawn: the cover it takes over stays till then. Shown (is-visible) is a frame
    // * or two before the spoiler's worker has drawn it
    timeout = window.setTimeout(open, DUST_WAIT);
    observer = new MutationObserver(() => {
      if(!dust.bluff.classList.contains('is-visible')) return;
      observer.disconnect();
      cancelFrame = requestWalletFrame(() => cancelFrame = requestWalletFrame(open));
    });
    observer.observe(dust.bluff, {attributes: true, attributeFilter: ['class']});
  });

  onCleanup(() => {
    stopWaiting();
    cancel?.();
  });

  return (
    <div
      ref={container}
      class={classNames(
        styles.reveal,
        phase() === 'covered' && styles.isCovered,
        phase() === 'waving' && styles.isWaving,
        props.class
      )}
    >
      {/* * each of the two orders its own text (the global `[dir="auto"]` gives that to the element itself) */}
      <div ref={textElement} class={styles.text} dir="auto">{wrapEmojiText(props.text)}</div>
      <Show when={dusty()}>{dust.layer}</Show>
    </div>
  );
}

/**
 * Dust over the text: a bluff spoiler laid out as the text itself is, its letters there but not seen, so that the
 * dust lies on the very lines the text takes
 */
function createDust(text: string, textColor?: string) {
  const layer = document.createElement('div');
  layer.className = styles.dust;
  layer.dir = 'auto';
  layer.setAttribute('aria-hidden', 'true');

  const letters = document.createElement('span');
  letters.className = styles.letters;
  letters.append(wrapEmojiText(text));
  const bluff = createBluffTextSpoiler([letters], textColor);
  bluff.classList.add(styles.bluff);
  layer.append(bluff);
  return {layer, bluff};
}
