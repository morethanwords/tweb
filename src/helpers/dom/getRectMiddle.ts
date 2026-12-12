export default function getRectMiddle(rect: DOMRect) {
  return {clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2};
}
