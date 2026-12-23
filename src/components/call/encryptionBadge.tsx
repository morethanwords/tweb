import {createEffect, createSignal, createUniqueId, For, JSX, on, onCleanup, Show} from 'solid-js';
import sequentialDom from '@helpers/sequentialDom';
import classNames from '@helpers/string/classNames';
import liteMode from '@helpers/liteMode';
import {STANDARD_TRANSITION_EASING} from '@helpers/standardTransition';
import {emojiFingerprint} from '@lib/calls/e2e/emojiFingerprint';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import A11yButton from '@components/a11yButton';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import Modes from '@config/modes';
import {useObserveResize} from '@hooks/useObserveResize';

// Opening, macOS's spring, whose curve TGUIKit gives as this bezier (ContainableController.swift:
// listViewAnimationCurveSystem). Folding starts gently instead, so the text inside fades out before
// the card closes over it.
const OPEN_DURATION = 450;
const OPEN_EASING = 'cubic-bezier(.23, 1, .32, 1)';
const FOLD_DURATION = 350;
const FOLD_EASING = STANDARD_TRANSITION_EASING;
const LABEL_OUT_DURATION = 50;
const LABEL_IN_DURATION = 120;
const DETAILS_OUT_DURATION = 100;
// distinct emoji on a reel; it shows them twice over, so a turn ends where it began
const REEL_LENGTH = 4;

type Box = {left: number, top: number, width: number, height: number};

const center = (rect: Box) => ({
  x: rect.left + rect.width / 2,
  y: rect.top + rect.height / 2
});

const SURFACE_PIECES = ['tl', 't', 'tr', 'l', 'c', 'r', 'bl', 'b', 'br'] as const;
type SurfacePiece = typeof SURFACE_PIECES[number];

function getSurfaceTransforms(width: number, height: number, open: {width: number, height: number}, radius: number) {
  const dx = (open.width - width) / 2;
  const dy = (open.height - height) / 2;
  const sx = Math.max(0, width - 2 * radius) / (open.width - 2 * radius);
  const sy = Math.max(0, height - 2 * radius) / (open.height - 2 * radius);
  const transforms: {[piece in SurfacePiece]: string} = {
    tl: `translate(${dx}px, ${dy}px)`,
    t: `translateY(${dy}px) scaleX(${sx})`,
    tr: `translate(${-dx}px, ${dy}px)`,
    l: `translateX(${dx}px) scaleY(${sy})`,
    c: `scale(${sx}, ${sy})`,
    r: `translateX(${-dx}px) scaleY(${sy})`,
    bl: `translate(${dx}px, ${-dy}px)`,
    b: `translateY(${-dy}px) scaleX(${sx})`,
    br: `translate(${-dx}px, ${-dy}px)`
  };
  return transforms;
}

export interface EncryptionBadgeProps {
  emojis?: readonly string[];
  caption: string;
  shortCaption?: string;
  name?: string;
  tooltip?: string;
  title?: JSX.Element;
  text: JSX.Element;
  onExpandedChange?: (expanded: boolean) => void;
  class?: string;
}

export default function EncryptionBadge(props: EncryptionBadgeProps) {
  const emojis = () => props.emojis;
  const reelEmojis = emojiFingerprint(crypto.getRandomValues(new Uint8Array(8 * 4 * REEL_LENGTH)));
  const [expanded, setExpanded] = createSignal(false);

  const label = () => {
    const name = props.name ?? props.caption;
    const list = emojis();
    return list ? `${name}: ${list.join(' ')}` : name;
  };

  let track: HTMLDivElement;
  let card: HTMLElement;
  let surface: HTMLElement;
  const pieces = {} as {[piece in SurfacePiece]: HTMLElement};
  let labelEl: HTMLElement;
  let room: HTMLElement;
  let captionMeasure: HTMLElement;
  let details: HTMLElement;
  const slots: HTMLElement[] = [];
  const infoId = createUniqueId();

  const navigationItem: NavigationItem = {
    type: 'dropdown',
    noBlurOnPop: Modes.a11y,
    onPop: () => {
      morph(false);
    }
  };

  const running: Animation[] = [];
  let morphEnd: () => void;
  const setMorphing = (morphing: boolean) => {
    card.classList.toggle('is-morphing', morphing);
    track.classList.toggle('is-morphing', morphing);
  };
  const morph = (expand: boolean) => {
    if(expanded() === expand) {
      return;
    }

    if(expand) {
      appNavigationController.pushItem(navigationItem);
    } else {
      appNavigationController.removeItem(navigationItem);
    }

    const animates = liteMode.isAvailable('animations') && card.isConnected;
    const animate = animates && liteMode.isAvailable('motion');
    // Every box below is read on screen, where a press leaves the pill at `scale: .97` and on its
    // way back to 1 for a while yet. The morph runs inside the card, in its own units: divided by
    // that, its surface ends at the card's full size instead of 3% short of it — which the card's
    // own fill made up in the last frame, growing on every side.
    const scale = parseFloat(getComputedStyle(card).scale) || 1;
    let from: Box = card.getBoundingClientRect();
    // In mid-morph the painted bounds come from the animated surface corners, so restart from those bounds.
    if(morphEnd) {
      const topLeft = pieces.tl.getBoundingClientRect();
      const bottomRight = pieces.br.getBoundingClientRect();
      from = {
        left: topLeft.left,
        top: topLeft.top,
        width: bottomRight.right - topLeft.left,
        height: bottomRight.bottom - topLeft.top
      };
    }

    const slotsFrom = slots.map((slot) => slot.getBoundingClientRect());
    const labelFrom = labelEl.getBoundingClientRect();
    const detailsFrom = !expand && animate ? details.getBoundingClientRect() : undefined;
    let open = expand ? undefined : {width: card.offsetWidth, height: card.offsetHeight};

    morphEnd?.();
    running.splice(0).forEach((animation) => animation.cancel());

    // before the new shape's style is computed: what carries the pill in a wide panel would start
    // a transition of its own there, carrying the card away from what is measured below
    if(animate) {
      setMorphing(true);
    }

    setExpanded(expand);
    props.onExpandedChange?.(expand);

    if(!animate) {
      if(animates) {
        running.push(card.animate([{opacity: 0}, {opacity: 1}], {duration: 200, easing: 'ease-out'}));
      }

      return;
    }

    open ??= {width: card.offsetWidth, height: card.offsetHeight};
    const radius = parseFloat(getComputedStyle(card).borderTopLeftRadius);
    surface.style.width = open.width + 'px';
    surface.style.height = open.height + 'px';

    const to = card.getBoundingClientRect();
    const slotsTo = slots.map((slot) => slot.getBoundingClientRect());
    const labelTo = labelEl.getBoundingClientRect();

    const fromCenter = center(from);
    const toCenter = center(to);
    const dx = (fromCenter.x - toCenter.x) / scale;
    const dy = (fromCenter.y - toCenter.y) / scale;
    const options: KeyframeAnimationOptions = expand ?
      {duration: OPEN_DURATION, easing: OPEN_EASING} :
      {duration: FOLD_DURATION, easing: FOLD_EASING};
    const run = (element: HTMLElement, keyframes: Keyframe[], animationOptions = options) => {
      const animation = element.animate(keyframes, animationOptions);
      running.push(animation);
      return animation;
    };

    const cardAnimation = run(card, [{transform: `translate(${dx}px, ${dy}px)`}, {transform: 'none'}]);

    // Transform the corners and edges separately so resizing stays on the compositor and preserves the corner radius.
    const surfaceFrom = getSurfaceTransforms(from.width / scale, from.height / scale, open, radius);
    const surfaceTo = getSurfaceTransforms(to.width / scale, to.height / scale, open, radius);
    SURFACE_PIECES.forEach((piece) => {
      run(pieces[piece], [{transform: surfaceFrom[piece]}, {transform: surfaceTo[piece]}], {...options, fill: 'forwards'});
    });

    slots.forEach((slot, index) => {
      const slotFrom = slotsFrom[index];
      const slotTo = slotsTo[index];
      run(slot, [{
        transform: `translate(${(slotFrom.left - slotTo.left) / scale - dx}px, ${(slotFrom.top - slotTo.top) / scale - dy}px) scale(${slotFrom.height / slotTo.height})`
      }, {
        transform: 'none'
      }]);
    });

    // The label rides with the top edge, and fades on a clock of its own: keyframe offsets would
    // follow the eased progress, which the opening curve rushes through at the start.
    const labelShift = `translate(${(center(labelFrom).x - center(labelTo).x) / scale - dx}px, ${(labelFrom.top - labelTo.top) / scale - dy}px)`;
    run(labelEl, [{transform: labelShift}, {transform: 'none'}]);
    run(labelEl, [{opacity: expand ? 1 : 0}, {opacity: expand ? 0 : 1}], expand ?
      {duration: LABEL_OUT_DURATION, easing: 'ease-out'} :
      {duration: LABEL_IN_DURATION, delay: FOLD_DURATION - LABEL_IN_DURATION, easing: 'ease-in', fill: 'backwards'});

    if(detailsFrom) {
      Object.assign(details.style, {
        display: 'block',
        position: 'absolute',
        top: ((detailsFrom.top - to.top) / scale - dy) + 'px',
        left: ((detailsFrom.left - to.left) / scale - dx) + 'px',
        width: detailsFrom.width / scale + 'px'
      });
      run(details, [{opacity: 1}, {opacity: 0}], {duration: DETAILS_OUT_DURATION, easing: 'ease-out', fill: 'forwards'});
    }

    morphEnd = () => {
      morphEnd = undefined;
      setMorphing(false);
      if(detailsFrom) {
        details.removeAttribute('style');
      }
    };

    cardAnimation.finished.then(() => morphEnd?.(), () => {});
  };

  onCleanup(() => {
    appNavigationController.removeItem(navigationItem);
    if(expanded()) {
      props.onExpandedChange?.(false);
    }
  });

  const [isShort, setShort] = createSignal(false);
  let isFitScheduled = false;
  const fitCaption = () => {
    if(isFitScheduled || !props.shortCaption) return;
    isFitScheduled = true;
    sequentialDom.measure(() => {
      isFitScheduled = false;
      if(expanded() || !card.isConnected) return;
      const style = getComputedStyle(card);
      const cardWidth = style.boxSizing === 'border-box' ?
        card.offsetWidth :
        card.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const available = room.offsetWidth - (cardWidth - labelEl.offsetWidth);
      const short = captionMeasure.offsetWidth > available + .5;
      sequentialDom.mutate(() => setShort(short));
    });
  };

  useObserveResize(() => room, fitCaption);
  useObserveResize(() => card, fitCaption);
  createEffect(on([() => props.caption, () => props.shortCaption, expanded], fitCaption, {defer: true}));

  const caption = () => props.shortCaption && isShort() ? props.shortCaption : props.caption;

  const slot = (index: number) => (
    <span class="encryption-badge-emoji" ref={(element) => slots[index] = element}>
      <Show
        when={emojis()?.[index]}
        keyed
        fallback={liteMode.isAvailable('motion') ? (
          <span class="encryption-badge-reel">
            <For each={[0, 1, 2, 3, 0, 1, 2]}>
              {(position) => <span>{wrapEmojiText(reelEmojis[index * REEL_LENGTH + position])}</span>}
            </For>
          </span>
        ) : (
          // a reel that cannot spin would stand still on four random emoji, which read as a key
          <span class="encryption-badge-emoji-pending" />
        )}
      >
        {(emoji) => <span class="encryption-badge-emoji-value">{wrapEmojiText(emoji)}</span>}
      </Show>
    </span>
  );

  return (
    <div class={classNames('encryption-badge', expanded() && 'is-expanded', props.class)}>
      <div class="encryption-badge-overlay" onClick={() => morph(false)} />
      <div class="encryption-badge-track" ref={track}>
        <span class="encryption-badge-room" ref={room} aria-hidden="true" />
        <A11yButton
          ref={(element) => card = element}
          // static, the state in classList: a reactive class would drop the `is-morphing` the morph
          // adds, if the key landed mid-way
          class="encryption-badge-card"
          classList={{'is-expanded': expanded(), 'is-syncing': !emojis()}}
          aria-label={label()}
          title={expanded() ? undefined : props.tooltip}
          aria-busy={emojis() ? undefined : 'true'}
          aria-expanded={expanded()}
          aria-describedby={expanded() ? infoId : undefined}
          onClick={() => morph(!expanded())}
          onFocusOut={(e: FocusEvent) => {
            if(expanded() && !card.contains(e.relatedTarget as Node)) morph(false);
          }}
        >
          <span class="encryption-badge-surface" ref={surface} aria-hidden="true">
            <For each={SURFACE_PIECES}>
              {(piece) => <span class={'encryption-badge-surface-' + piece} ref={(element) => pieces[piece] = element} />}
            </For>
          </span>
          {slot(0)}
          {slot(1)}
          <span class="encryption-badge-label" ref={labelEl} aria-hidden="true">{caption()}</span>
          <span class="encryption-badge-label-measure" ref={captionMeasure} aria-hidden="true">{props.caption}</span>
          {slot(2)}
          {slot(3)}
          <span class="encryption-badge-details" ref={details} aria-hidden="true">
            <span class="encryption-badge-title">{props.title ?? props.caption}</span>
            <span class="encryption-badge-info" id={infoId}>{props.text}</span>
          </span>
        </A11yButton>
      </div>
      <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{label()}</span>
    </div>
  );
}
