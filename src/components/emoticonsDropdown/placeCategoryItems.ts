import findAndSplice from '@helpers/array/findAndSplice';

export type CategoryItem = {element: HTMLElement, document: {id: DocId}};

export function takeCategoryItem<T extends CategoryItem>(
  items: T[],
  document: T['document'],
  make: (document: T['document']) => T
) {
  return findAndSplice(items, (item) => item.document.id === document.id) ?? make(document);
}

/** An item already in place is left alone (a move blanks a transferred placeholder canvas); the caller takes out items of documents not in the list first. */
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

    const item = takeCategoryItem(items, document, make);
    const before = items[idx];
    items.splice(idx, 0, item);
    if(before) before.element.before(item.element);
    else container.append(item.element);
    onPlaced?.(item);
  });
}
