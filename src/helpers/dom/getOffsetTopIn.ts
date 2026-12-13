/**
 * Where an element's top stands in what `container` scrolls, in the container's own px: summed through the offsets, so
 * a transform playing on the container or on anything between them (a zoom, a scale as it opens) does not change it.
 * The container has to be an offset parent of the element's chain: a positioned one.
 */
export default function getOffsetTopIn(element: HTMLElement, container: HTMLElement) {
  let top = 0;
  for(let at = element; at && at !== container; at = at.offsetParent as HTMLElement) {
    top += at.offsetTop;
  }

  return top;
}
