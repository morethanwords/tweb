/**
 * `container` must be in the offset-parent chain. Unlike viewport rects, these positions ignore intervening
 * transforms.
 */
export default function getOffsetTopIn(element: HTMLElement, container: HTMLElement) {
  let top = 0;
  for(let at = element; at && at !== container; at = at.offsetParent as HTMLElement) {
    top += at.offsetTop;
  }

  return top;
}
