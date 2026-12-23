export function textSpan(text: string) {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
}

export function attachPlainClickEvent(element: HTMLElement, callback: EventListener) {
  element.addEventListener('click', callback);
}
