import {JSX, Ref, Show} from 'solid-js';
import {Dynamic} from 'solid-js/web';

import LottieAnimation from '@components/lottieAnimation';
import type LottiePlayer from '@lib/lottie/lottiePlayer';
import {usePromiseCollector} from '@components/solidJsTabs/promiseCollector';
import noop from '@helpers/noop';
import classNames from '@helpers/string/classNames';
import lottieLoader, {LottieAssetName, PreloadedLottieAsset} from '@lib/lottie/lottieLoader';

import styles from '@components/mediaHeader.module.scss';

/**
 * Compound header (icon → title → subtitle). `MediaHeader.Sticker` takes a lottie asset (`name`, or `animationData`
 * fetched from a tab's `getInitArgs`) or custom JSX (`element`) in a square box; media that is not square goes
 * straight into `<MediaHeader>` as a child. Distance around the block comes from `marginTop` / `marginBottom`; a
 * `Title`/`Subtitle` pair rendered loose, without a `<MediaHeader>` around it, gets no gap.
 */
function MediaHeader(props: {
  class?: string,
  children?: JSX.Element,
  marginTop?: boolean,
  marginBottom?: boolean,
  /** The block sits on a `MediaHeader.Backdrop`: the copy turns white and stacks above it */
  onBackdrop?: boolean,
  align?: 'start'
}): JSX.Element {
  return (
    <div
      class={classNames(
        styles.container,
        props.align === 'start' && styles.alignStart,
        props.onBackdrop && styles.onBackdrop,
        props.marginTop && styles.marginTop,
        props.marginBottom && styles.marginBottom,
        props.class
      )}
    >
      {props.children}
    </div>
  );
}

/** Fills the header behind everything else; needs `onBackdrop` on the header */
MediaHeader.Backdrop = function MediaHeaderBackdrop(props: {
  class?: string,
  children?: JSX.Element
}): JSX.Element {
  return <div class={classNames(styles.backdrop, props.class)}>{props.children}</div>;
};

export type MediaHeaderStickerProps = {
  /** Built-in lottie asset name. Mutually exclusive with `animationData` and `element`. */
  name?: LottieAssetName,
  /** A built-in asset whose fetch a tab started in `getInitArgs`; the tab holds its slide-in until the first frame */
  animationData?: PreloadedLottieAsset,
  /** Custom JSX (SVG, canvas, monkey container, …). Mutually exclusive with `name`. */
  element?: JSX.Element | (() => JSX.Element),
  size?: number,
  class?: string,
  restartOnClick?: boolean,
  /** Fires once the sticker can display: with the lottie player for `name`, with nothing for `element` */
  onReady?: (animation?: LottiePlayer) => void,
  ref?: Ref<HTMLDivElement>
};

MediaHeader.Sticker = function MediaHeaderSticker(props: MediaHeaderStickerProps): JSX.Element {
  const size = () => props.size || 130;
  const promiseCollector = usePromiseCollector();

  if(props.element) {
    props.onReady?.();
  }

  return (
    <div
      class={classNames(styles.sticker, props.class)}
      style={{'--sticker-size': size() + 'px'}}
      ref={props.ref}
    >
      <Show
        when={props.name || props.animationData}
        fallback={typeof(props.element) === 'function' ? props.element() : props.element}
      >
        <LottieAnimation
          class={styles.lottie}
          size={size()}
          lottieLoader={lottieLoader}
          restartOnClick={props.restartOnClick ?? true}
          name={props.name}
          animationData={props.animationData}
          onPromise={(promise) => {
            promise.then(props.onReady);
            if(props.animationData) {
              // a sticker that fails to load must not keep its tab from opening
              promiseCollector.collect(promise.then((player) => lottieLoader.waitForFirstFrame(player)).catch(noop));
            }
          }}
        />
      </Show>
    </div>
  );
};

export type MediaHeaderTitleProps = {
  class?: string,
  tag?: 'div' | 'h1' | 'h2',
  size?: 20 | 24,
  children?: JSX.Element
};

MediaHeader.Title = function MediaHeaderTitle(props: MediaHeaderTitleProps): JSX.Element {
  return (
    <Dynamic
      component={props.tag || 'div'}
      data-popup-title
      class={classNames(
        styles.title,
        props.size === 20 && styles.title20,
        props.class
      )}
    >
      {props.children}
    </Dynamic>
  );
};

export type MediaHeaderSubtitleProps = {
  class?: string,
  color?: 'secondary' | 'danger',
  children?: JSX.Element
};

MediaHeader.Subtitle = function MediaHeaderSubtitle(props: MediaHeaderSubtitleProps): JSX.Element {
  return (
    <div
      class={classNames(
        styles.subtitle,
        props.color && styles[props.color],
        props.class
      )}
    >
      {props.children}
    </div>
  );
};

export default MediaHeader;
