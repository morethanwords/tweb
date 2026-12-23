const ANIMATION: KeyframeAnimationOptions = {fill: 'both'};

/**
 * Plays `keyframes` holding their first and last frames: cancelling such an animation puts its element back as it
 * was, so it is cancelled only as the element goes (`removeWithAnimations`)
 */
export default function animateHeld(element: HTMLElement, keyframes: Keyframe[], options: number | KeyframeAnimationOptions) {
  return element.animate(keyframes, {...ANIMATION, ...(typeof(options) === 'number' ? {duration: options} : options)});
}
