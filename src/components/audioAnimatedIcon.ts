import createElementFromMarkup from '@helpers/createElementFromMarkup';
import forwardMarkup from '@/assets/audioIcons/forward.svg?raw';
import pauseplayMarkup from '@/assets/audioIcons/pauseplay.svg?raw';
import playpauseMarkup from '@/assets/audioIcons/playpause.svg?raw';
import rewindMarkup from '@/assets/audioIcons/rewind.svg?raw';


export type AudioAnimatedIconName = 'playpause' | 'pauseplay' | 'forward' | 'rewind';

const MARKUP: Record<AudioAnimatedIconName, string> = {
  playpause: playpauseMarkup,
  pauseplay: pauseplayMarkup,
  forward: forwardMarkup,
  rewind: rewindMarkup
};

/** Chrome no longer renders SMIL (since 150): the animated value never reaches the element. A glyph's keyframes are replayed through the Web Animations API instead; only the path morph stays on SMIL, since `d` is animatable as CSS in Chrome and Firefox but not Safari. Chosen per glyph, not per browser */
const CAN_ANIMATE = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
const CAN_ANIMATE_PATH = CAN_ANIMATE && typeof CSS !== 'undefined' && !!CSS.supports?.('d', 'path("M 0 0")');

type GlyphAnimation = {target: SVGElement, keyframes: Keyframe[], duration: number};

const parseDuration = (value: string) => parseFloat(value) * (value.endsWith('ms') ? 1 : 1000);

function transformFunction(type: string, value: string) {
  const [first, second, third] = value.trim().split(/[\s,]+/);
  switch(type) {
    case 'translate':
      return `translate(${first}px, ${second || 0}px)`;
    case 'scale':
      return `scale(${first}, ${second || first})`;
    case 'rotate':
      return third === undefined ?
        `rotate(${first}deg)` :
        `translate(${second}px, ${third}px) rotate(${first}deg) translate(${-parseFloat(second)}px, ${-parseFloat(third)}px)`;
    default:
      return '';
  }
}

/** Reads a glyph's SMIL declarations as Web Animations keyframes. Exported for the tests: the conversion has to keep matching the assets */
export function readGlyphAnimations(svg: SVGSVGElement): GlyphAnimation[] {
  const byTarget = new Map<SVGElement, SVGAnimationElement[]>();
  (Array.from(svg.querySelectorAll('animate, animateTransform')) as SVGAnimationElement[]).forEach((animation) => {
    const target = animation.parentElement as any as SVGElement;
    const list = byTarget.get(target);
    if(list) list.push(animation);
    else byTarget.set(target, [animation]);
  });

  const result: GlyphAnimation[] = [];
  byTarget.forEach((animations, target) => {
    // All declarations for a glyph are authored with the same duration, offsets and easing.
    const first = animations[0];
    const duration = parseDuration(first.getAttribute('dur'));
    const offsets = first.getAttribute('keyTimes').split(';').map(Number);
    const splines = (first.getAttribute('keySplines') || '').split(';').filter(Boolean);

    const keyframes = offsets.map((offset, index): Keyframe => {
      const keyframe: Keyframe = {offset};
      let transform = '';

      animations.forEach((animation) => {
        const value = animation.getAttribute('values').split(';')[index].trim();
        if(animation.getAttribute('attributeName') === 'd') {
          keyframe.d = `path("${value}")`;
          return;
        }

        const piece = transformFunction(animation.getAttribute('type'), value);
        transform = animation.getAttribute('additive') === 'sum' && transform ? `${transform} ${piece}` : piece;
      });

      if(transform) {
        keyframe.transform = transform;
      }

      // a spline describes the segment that STARTS at its keyframe, which is what `easing` means here
      const spline = splines[index];
      if(spline) {
        keyframe.easing = `cubic-bezier(${spline.trim().split(/[\s,]+/).join(', ')})`;
      }

      return keyframe;
    });

    result.push({target, keyframes, duration});
  });

  return result;
}

export type AudioAnimatedIcon = {
  element: SVGSVGElement,
  duration: number,
  play: () => void,
  elapsed: () => number,
  seek: (ms: number) => void
};

export default function createAudioAnimatedIcon(name: AudioAnimatedIconName, autoplay?: boolean): AudioAnimatedIcon {
  const element = createElementFromMarkup(MARKUP[name]) as any as SVGSVGElement;
  element.classList.add('audio-animated-icon');

  const parsed = readGlyphAnimations(element);
  const morphsPath = parsed.some(({keyframes}) => keyframes.some((keyframe) => keyframe.d));

  if(!CAN_ANIMATE || (morphsPath && !CAN_ANIMATE_PATH)) {
    const animations = Array.from(element.querySelectorAll('animate, animateTransform')) as SVGAnimationElement[];
    // The start is declared on the element rather than triggered afterwards: `beginElement()` on a
    // node inserted in this same task can be dropped, because its timeline has not started yet.
    if(autoplay) {
      animations.forEach((animation) => animation.setAttribute('begin', '0s'));
    }

    return {
      element,
      duration: parsed[0]?.duration || 0,
      play: () => animations.forEach((animation) => animation.beginElement()),
      // Both deliberately inert: seeking SMIL into the middle of a morph is what froze the glyph the
      // last time it was tried, so a morph on this path always runs from its own first frame.
      elapsed: () => 0,
      seek: () => {}
    };
  }

  element.querySelectorAll('animate, animateTransform').forEach((animation) => animation.remove());
  // SMIL turns about the user-space origin; CSS would turn about the middle of the view box
  parsed.forEach(({target, keyframes}) => {
    if(keyframes.some((keyframe) => keyframe.transform)) {
      target.style.transformOrigin = '0px 0px';
    }
  });

  let animations: Animation[];
  const start = (offset?: number) => {
    animations = parsed.map(({target, keyframes, duration}) => {
      const animation = target.animate(keyframes, {duration, fill: 'forwards'});
      if(offset) animation.currentTime = offset;
      return animation;
    });
  };

  if(autoplay) {
    start();
  }

  return {
    element,
    duration: parsed[0]?.duration || 0,
    play: () => {
      animations?.forEach((animation) => animation.cancel());
      start();
    },
    elapsed: () => (animations?.[0]?.currentTime as number) || 0,
    seek: (ms) => {
      if(animations) animations.forEach((animation) => animation.currentTime = ms);
      else start(ms);
    }
  };
}

export function createPlayPauseIcon(getContainer: () => HTMLElement) {
  let playing: boolean;
  let current: AudioAnimatedIcon;

  return (next: boolean, animate = true) => {
    if(playing === next) {
      return;
    }

    const isFirst = playing === undefined;
    playing = next;

    const shouldAnimate = animate && !isFirst;
    const name: AudioAnimatedIconName = shouldAnimate ?
      (next ? 'playpause' : 'pauseplay') :
      (next ? 'pauseplay' : 'playpause');

    const icon = createAudioAnimatedIcon(name, shouldAnimate);

    // the two files are the same move in opposite directions: a morph that interrupts another starts as far from its own beginning as the one it cut short had left to run
    if(shouldAnimate && current) {
      const elapsed = Math.min(current.elapsed(), icon.duration);
      if(elapsed) {
        icon.seek(icon.duration - elapsed);
      }
    }

    current = icon;
    getContainer().replaceChildren(icon.element);
  };
}
