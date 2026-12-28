const MESSAGE_BUBBLE = '.bubble[role="article"][data-mid]:not(.is-date):not(.is-sponsored)';
const MENU_MARKER = 'data-message-a11y-menu';
const DOCUMENT_ROW = '.document-container.grouped-item[data-mid]';
const TEXT_FOCUS = 'data-message-a11y-text';

function getMenuBubble(target: EventTarget | null) {
  const element = target as Element | null;
  const bubble = element?.closest?.<HTMLElement>(MESSAGE_BUBBLE);
  return bubble?.hasAttribute(MENU_MARKER) && !bubble.closest('.bubbles.is-selecting') ? bubble : undefined;
}

/** An explicit activation of the existing message focus, not another
 * summary button. The same Web K context menu handles all input methods. */
export function openMobileMessageMenu(bubble: HTMLElement) {
  if(!bubble.isConnected || getMenuBubble(bubble) !== bubble) return false;
  const wrapper = bubble.querySelector<HTMLElement>(':scope > .bubble-content-wrapper');
  if(!wrapper) return false;
  const {left, top, width, height} = wrapper.getBoundingClientRect();
  const win = bubble.ownerDocument.defaultView || window;
  // Dispatch from the actual bubble content so the existing menu retains
  // the full message context and its correct target, not the browser menu.
  wrapper.dispatchEvent(new win.MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 0,
    clientX: left + width / 2, clientY: top + height / 2
  }));
  return true;
}

/** Keep the original article and readable text. Its direct click activation
 * exposes the browser's normal accessibility click action; a physical tap
 * on descendants remains with Web K's original gesture handler. */
export function enableMobileMessageActions(bubble: HTMLElement) {
  if(!bubble.matches(MESSAGE_BUBBLE) || !bubble.querySelector(':scope > .bubble-content-wrapper') ||
    bubble.hasAttribute(MENU_MARKER)) return;
  bubble.setAttribute(MENU_MARKER, '');
  bubble.setAttribute('aria-haspopup', 'menu');
  bubble.addEventListener('click', (event) => {
    if(event.target !== bubble || event.defaultPrevented || !openMobileMessageMenu(bubble)) return;
    event.preventDefault();
    event.stopPropagation();
  });
}

// Expose the actual DOM text as an independent, unlabelled reading target
// for native screen-reader text granularity. The article's summary stays
// available, and neither text nor controls are duplicated or hidden.
export function enableNativeMobileTextFocus(element: HTMLElement) {
  if(element.hasAttribute('tabindex')) return;
  element.tabIndex = 0;
  element.setAttribute(TEXT_FOCUS, '');
}

// Preserve native controls and their ordinary activation; only an explicit
// context-menu gesture on a grouped file's own control is a file menu.
const INDEPENDENT = [
  'button', 'a', 'input', 'select', 'textarea', 'label', 'summary', '[tabindex]',
  '[contenteditable]', '[data-text-link]', '[role="button"]', '[role="link"]',
  '[role="checkbox"]', '[role="radio"]', '[role="slider"]', '[role="menuitem"]',
  '[role="option"]', '[role="switch"]', '[data-poll-option-idx]', '[data-checklist-item-id]',
  '.name', '.peer-title', '.reply', '.document', '.audio', '.attachment', '.webpage',
  '.bubble-beside-button', '.reply-markup-button', '.bubble-view-button',
  '.bubble-service-button', '.bubbles-group-avatar', '.code-header-button',
  '.spoiler', '.media-spoiler', '.time-widget-network', 'reaction-element',
  'replies-element', 'poll-element', 'video', 'audio', 'iframe'
].join(',');

/** The menu is anchored to the actual current message or file control.
 * Never take a long press from an independent link, poll or media control. */
export function mobileMessageHoldAction(target: EventTarget | null): HTMLElement | undefined {
  const element = target as Element | null;
  const bubble = getMenuBubble(target);
  if(!element || !bubble) return;
  const row = element.closest<HTMLElement>(DOCUMENT_ROW);
  const fileAction = row?.querySelector<HTMLElement>(':scope > .document-wrapper > .document > .document-ico:is(button, [tabindex])');
  if(fileAction && fileAction.contains(element)) return fileAction;
  const documentItem = fileAction?.closest('.document');
  if(fileAction && documentItem?.contains(element) && !element.closest('a, button, input, select, textarea, [role="button"], [role="link"], [contenteditable]')) return fileAction;
  const control = element.closest(INDEPENDENT);
  if(control && control !== bubble && bubble.contains(control) && !control.hasAttribute(TEXT_FOCUS)) return;
  return fileAction || bubble;
}
