import removeWithAnimations from '@helpers/dom/removeWithAnimations';

export default function fadeOutFromCurrent(element: Element, duration: number) {
  return element.animate(
    [{opacity: getComputedStyle(element).opacity}, {opacity: 0}],
    {duration, easing: 'ease-out', fill: 'forwards'}
  );
}

export function fadeOutAndRemove(element: Element, duration: number) {
  return fadeOutFromCurrent(element, duration).finished.catch(() => {}).then(() => removeWithAnimations(element));
}
