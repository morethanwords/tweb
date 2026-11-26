import findAndSplice from '@helpers/array/findAndSplice';

export type CategoryItem = {element: HTMLElement, document: {id: DocId}};

/** The item of `document`, taken out of `items` to be put elsewhere, or made when the category has none */
export function takeCategoryItem<T extends CategoryItem>(
  items: T[],
  document: T['document'],
  make: (document: T['document']) => T
) {
  return findAndSplice(items, (item) => item.document.id === document.id) ?? make(document);
}

/**
 * Orders a category's items - the array and their elements in `container` - as `documents`, front to back: an item
 * that stands where it should already is left where it is (a move blanks a transferred placeholder canvas), any other
 * is moved there, or made. The items of documents not in the list are the caller's to take out first.
 */
export default function placeCategoryItems<T extends CategoryItem>({items, container, documents, make, onPlaced}: {
  items: T[],
  container: HTMLElement,
  documents: T['document'][],
  make: (document: T['document']) => T,
  onPlaced?: (item: T) => void
}) {
  documents.forEach((document, idx) => {
    if(items[idx]?.document.id === document.id) {
      return;
    }

    // * the ones before it are the list's already, so it is found further on, if at all
    const item = takeCategoryItem(items, document, make);
    const before = items[idx];
    items.splice(idx, 0, item);
    if(before) before.element.before(item.element);
    else container.append(item.element);
    onPlaced?.(item);
  });
}
