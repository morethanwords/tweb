/** What a mocked `i18n` gives: its key, as the text of a span */
export function i18nKeySpan(key: string) {
  const span = document.createElement('span');
  span.textContent = key;
  return span;
}

/** A mocked `attachClickEvent`: a plain click listener */
export function attachPlainClickEvent(element: HTMLElement, callback: EventListener) {
  element.addEventListener('click', callback);
}
