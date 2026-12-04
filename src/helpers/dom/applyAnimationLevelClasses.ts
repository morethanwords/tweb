import type {AnimationLevel} from '@helpers/liteMode';

/** The body carries every animation level up to `level`, so `@include animation-level(1)` holds at full too */
export default function applyAnimationLevelClasses(level: AnimationLevel) {
  document.body.classList.toggle('animation-level-0', level === 0);
  document.body.classList.toggle('animation-level-1', level >= 1);
  document.body.classList.toggle('animation-level-2', level === 2);
}
