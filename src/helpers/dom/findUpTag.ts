export default function findUpTag(el: any, tag: string): HTMLElement {
  return el.closest(tag);
}
