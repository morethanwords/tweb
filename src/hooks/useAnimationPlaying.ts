import {createSignal, onCleanup} from 'solid-js';
import animationIntersector, {AnimationItemNested} from '@components/animationIntersector';

type ObserveOptions = Omit<Parameters<typeof animationIntersector.addAnimation>[0], 'animation'>;

/** `observe` registers the element with the intersector (play and pause stay with the caller), unregistering with the current owner. */
export default function useAnimationPlaying() {
  const [playing, setPlaying] = createSignal(false);

  const observe = (options: ObserveOptions) => {
    const animation = new AnimationItemNested({
      onPlay: () => setPlaying(true),
      onPause: () => setPlaying(false)
    });

    animationIntersector.addAnimation({...options, animation});
    onCleanup(() => animationIntersector.removeAnimationByPlayer(animation));
  };

  return [playing, observe] as const;
}
