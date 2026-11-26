/** Makes `range` the document's selection */
export function selectRange(range: Range) {
  const selection = document.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Selects `range` and copies it as the browser would: whether the page made the copy itself, and what it put in */
export function copySelection(range: Range) {
  selectRange(range);
  const data: Map<string, string> = new Map();
  const event = new Event('copy', {cancelable: true});
  Object.defineProperty(event, 'clipboardData', {value: {setData: (type: string, value: string) => data.set(type, value)}});
  document.dispatchEvent(event);
  return {copied: event.defaultPrevented, text: data.get('text/plain'), html: data.get('text/html')};
}
