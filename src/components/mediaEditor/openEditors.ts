// kept apart from the editor, which is loaded on demand: an account switch closes these without loading it
const openEditors: Set<() => void> = new Set();

export function trackOpenMediaEditor(close: () => void) {
  openEditors.add(close);
  return () => openEditors.delete(close);
}

export function closeAllMediaEditors() {
  [...openEditors].forEach((close) => close());
}
