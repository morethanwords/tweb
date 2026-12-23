import findUpClassName from '@helpers/dom/findUpClassName';

export default function getSelectionElementFromTarget(target: EventTarget | HTMLElement) {
  return findUpClassName(target, 'grouped-item') || findUpClassName(target, 'bubble');
}
