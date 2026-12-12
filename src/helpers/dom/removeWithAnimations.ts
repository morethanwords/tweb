// Cancel subtree animations before removal so loops stop on retained nodes and fill effects cannot reappear when reattached.
export default function removeWithAnimations(element: Element) {
  element.getAnimations({subtree: true}).forEach((animation) => animation.cancel());
  element.remove();
}
