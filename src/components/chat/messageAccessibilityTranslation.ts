/** The accessibility summary must follow the text the renderer actually
 * committed, not a requested language or a pending cache entry. Keep the
 * display text in a WeakMap: the DOM marker identifies the mounted source. */
type TranslationKind = 'body' | 'pollQuestion' | 'pollDescription';
type DisplayedTranslation = {kind: TranslationKind, text: string};

export const MESSAGE_A11Y_TRANSLATION_EVENT = 'message-a11y-translation-change';
const MARKER = 'data-message-a11y-translated';
const displayed = new WeakMap<HTMLElement, DisplayedTranslation>();

export function publishDisplayedTranslation(element: HTMLElement, text: string | undefined, kind: TranslationKind = 'body') {
  const previous = displayed.get(element);
  if(text === undefined) {
    if(!previous) return;
    displayed.delete(element);
    element.removeAttribute(MARKER);
  } else {
    if(previous?.kind === kind && previous.text === text) return;
    displayed.set(element, {kind, text});
    element.setAttribute(MARKER, kind);
  }
  const win = element.ownerDocument.defaultView || window;
  element.dispatchEvent(new win.Event(MESSAGE_A11Y_TRANSLATION_EVENT, {bubbles: true}));
}

export function getDisplayedTranslation(root: HTMLElement, kind: TranslationKind = 'body'): string | undefined {
  const owner = root.closest('.bubble');
  const elements = root.querySelectorAll<HTMLElement>('[' + MARKER + '="' + kind + '"]');
  for(const element of Array.from(elements)) {
    // A reply/preview, an adjacent bubble, or a hidden retained renderer is
    // not the current message's displayed body.
    if(element.closest('.bubble') !== owner ||
      element.closest('.reply, [hidden], [inert], [aria-hidden="true"]')) continue;
    const value = displayed.get(element);
    if(value?.kind === kind) return value.text;
  }
}
