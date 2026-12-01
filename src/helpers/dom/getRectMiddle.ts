/** The middle of a box as a pointer's place: where a press that has no place of its own (a key's) is taken to be. */
export default function getRectMiddle(rect: DOMRect) {
  return {clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2};
}
