export default function fadeOutFromCurrent(element: Element, duration: number) {
  return element.animate(
    [{opacity: getComputedStyle(element).opacity}, {opacity: 0}],
    {duration, easing: 'ease-out', fill: 'forwards'}
  );
}
