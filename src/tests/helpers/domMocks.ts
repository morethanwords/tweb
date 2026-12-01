/** A span of this text: what a mocked `i18n` gives for its key, or a mocked title wrapper for its text */
export function textSpan(text: string) {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
}

/** A mocked `attachClickEvent`: a plain click listener */
export function attachPlainClickEvent(element: HTMLElement, callback: EventListener) {
  element.addEventListener('click', callback);
}
