import {defaultEasing} from '@helpers/easings';
import {lerp} from '@helpers/lerp';
import {requestRAF} from '@helpers/solid/requestRAF';


type AnimateValueOptions = {
  easing?: (progress: number) => number;
  onEnd?: () => void;
  /** whose frames drive it: the tab's by default; what the app shows in another window (Document PiP) passes that one's */
  requestFrame?: (callback: () => void) => void;
};

export {simpleEasing} from '@helpers/easings';

export function animateValue<T extends number | number[]>(
  start: T,
  end: T,
  duration: number,
  callback: (value: T) => void,
  {easing = defaultEasing, onEnd = () => {}, requestFrame = requestRAF}: AnimateValueOptions = {}
) {
  let startTime: number;
  let canceled = false;

  function animateFrame() {
    if(canceled) return;
    const currentTime = performance.now();
    if(!startTime) startTime = currentTime;

    const elapsed = currentTime - startTime;
    const progress = duration ? Math.min(elapsed / duration, 1) : 1;
    const easedProgress = easing(progress);

    if(start instanceof Array && end instanceof Array) {
      const currentValues = start.map((startVal, index) => lerp(startVal, end[index], easedProgress));
      callback(currentValues as T);
    } else {
      callback(lerp(start as number, end as number, easedProgress) as T);
    }

    if(progress < 1) {
      requestFrame(animateFrame);
    } else {
      onEnd();
    }
  }

  requestFrame(animateFrame);

  return () => {
    canceled = true;
  };
}
