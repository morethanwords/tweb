import pause from '@helpers/schedulers/pause';
import {I18n, type LangPackKey} from '@lib/langPack';

export default async function waitForElement<T extends HTMLElement = HTMLElement>(selector: string, attempts = 50, interval = 20, root: ParentNode = document) {
  for(let attempt = 0; attempt < attempts; ++attempt) {
    const element = root.querySelector<T>(selector);
    if(element) return element;
    await pause(interval);
  }
}

export async function clickWhenShown(selector: string) {
  const current = storyGuard();
  const element = await waitForElement(selector);
  if(current()) element?.click();
}

let storyEpoch = 0;

/** A story opened, or every popup closed: what an earlier story was still waiting to press is not pressed any more */
export function nextStory() {
  ++storyEpoch;
}

/** Whether the story that asks is still the one shown: a story checks it before it presses anything after a wait */
export function storyGuard() {
  const epoch = storyEpoch;
  return () => epoch === storyEpoch;
}

/**
 * The popup `open` brings — of `selector` when given — not one another story opened meanwhile nor one still closing:
 * what a story presses is in it. Nothing once another story has been opened.
 */
export async function popupOpenedBy(open: () => unknown, selector = '.popup') {
  const current = storyGuard();
  const before = new Set(document.querySelectorAll('.popup'));
  await open();
  for(let attempt = 0; attempt < 100 && current(); ++attempt) {
    const popup = Array.from(document.querySelectorAll<HTMLElement>('.popup')).find((popup) => !before.has(popup) && popup.matches(selector));
    if(popup) return popup;
    await pause(50);
  }
}

/** Presses `selector` in `popup` once shown, unless the popup has gone or another story has been opened meanwhile */
export async function clickInPopup(popup: HTMLElement, selector: string, current = storyGuard()) {
  const element = popup && await waitForElement(selector, 50, 20, popup);
  if(element && popup.isConnected && current()) element.click();
}

export async function fillStoryInput(selector: string, text: string, root: ParentNode = document, current = storyGuard(), blur = false) {
  const field = await waitForElement(selector, 100, 50, root);
  if(!field?.isConnected || !current()) return;
  field.focus();
  if(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
    field.value = text;
    field.dispatchEvent(new Event('input', {bubbles: true}));
    if(blur) field.blur();
  } else {
    document.execCommand('insertText', false, text);
  }
}

// * what is coming in and will end (a menu growing, an out-in transition), not what loops for good
function settled(element: Element) {
  const coming = element?.getAnimations({subtree: true})
  .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity) ?? [];
  return Promise.all(coming.map((animation) => animation.finished.catch(() => {})));
}

// * a story is open once this string is in its popup and done coming in: between an out-in transition's two halves
// * nothing of it is shown
export async function waitForText(root: Element, key: LangPackKey) {
  const current = storyGuard();
  const text = I18n.format(key, true);
  for(let attempt = 0; attempt < 100; ++attempt) {
    if(!current()) return;
    if(root.textContent.includes(text) || Array.from(root.querySelectorAll<HTMLElement>('.i18n')).some((element) => {
      const intl = I18n.weakMap.get(element);
      return intl instanceof I18n.IntlElement && intl.key === key;
    })) return settled(root);
    await pause(50);
  }

  if(current()) throw new Error(`popupSandbox: ${key} did not appear`);
}

/** `waitForText` in the popup shown */
export async function waitForPopupText(key: LangPackKey) {
  const current = storyGuard();
  const popup = await waitForElement('.popup.active', 100, 50);
  if(!current()) return;
  if(!popup) throw new Error(`popupSandbox: no popup to show ${key}`);
  return waitForText(popup, key);
}

// A menu opens a few frames after the click on its toggle, and grows in: a story is open once its menu has
export async function waitForMenu(current = storyGuard()) {
  const menu = await waitForElement('.btn-menu.active', 100, 50);
  if(!current()) return;
  if(!menu) throw new Error('popupSandbox: the menu did not open');
  await settled(menu);
}

// * by the event the toggle listens to, which on a touch device is not a click
export async function openMenuWhenShown(selector: string) {
  const current = storyGuard();
  const [element, {simulateClickEvent}] = await Promise.all([waitForElement(selector), import('@helpers/dom/clickEvent')]);
  // * the menu is placed by its toggle where it stands at the click: after the popup has come in, not while it moves
  await settled(element?.closest('.popup')!);
  if(element?.isConnected && current()) simulateClickEvent(element);
  await waitForMenu(current);
}

// By the element's own text, so a translated pack finds the same one
export async function clickWhenShownTitled(selector: string, key: LangPackKey) {
  const current = storyGuard();
  const [, {simulateClickEvent}] = await Promise.all([waitForElement(selector, 100, 50), import('@helpers/dom/clickEvent')]);
  if(!current()) return;
  const title = I18n.format(key, true);
  const element = Array.from(document.querySelectorAll<HTMLElement>(selector)).find((element) => element.textContent.includes(title));
  // * a menu's item listens to what its toggle does, see `openMenuWhenShown`
  if(element?.matches('.btn-menu-item')) simulateClickEvent(element);
  else element?.click();
}
