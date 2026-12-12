const CANT_SORT_CLASS_NAME = 'cant-sort';

export function isSortableElement(element: HTMLElement, sortableClassName?: string) {
  return !!element &&
    !element.classList.contains(CANT_SORT_CLASS_NAME) &&
    (!sortableClassName || element.classList.contains(sortableClassName));
}

export default function getSortableRun(element: HTMLElement, sortableClassName?: string) {
  const items: HTMLElement[] = [element];

  for(
    let sibling = element.previousElementSibling as HTMLElement;
    isSortableElement(sibling, sortableClassName);
    sibling = sibling.previousElementSibling as HTMLElement
  ) {
    items.unshift(sibling);
  }

  for(
    let sibling = element.nextElementSibling as HTMLElement;
    isSortableElement(sibling, sortableClassName);
    sibling = sibling.nextElementSibling as HTMLElement
  ) {
    items.push(sibling);
  }

  return items;
}
