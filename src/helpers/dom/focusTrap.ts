/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {onAppWindowChange} from '@helpers/appWindow';
import isLastInputPointer from '@helpers/dom/inputModality';
import Modes from '@config/modes';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  'audio[controls]',
  'video[controls]',
  'iframe',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex^="-"])'
].join(',');

// Visible, enabled, focusable descendants of `container`, in DOM order.
export function getFocusableElements(container: HTMLElement) {
  return (Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)) as HTMLElement[])
  .filter((element) => {
    if(element.matches(':disabled') ||
      element.hasAttribute('tabindex') && element.tabIndex < 0 ||
      element.closest('[inert], [hidden], [aria-hidden="true"]')) {
      return false;
    }

    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    if(style?.visibility === 'hidden' || style?.visibility === 'collapse' || style?.display === 'none') {
      return false;
    }

    return !!(element.offsetWidth || element.offsetHeight || element.getClientRects().length);
  })
  .filter((element, _, elements) => {
    if(!element.matches('input[type="radio"][name]')) return true;
    const radio = element as HTMLInputElement;
    const group = elements.filter((other): other is HTMLInputElement =>
      other.matches('input[type="radio"]') &&
      (other as HTMLInputElement).name === radio.name &&
      (other as HTMLInputElement).form === radio.form
    );
    return radio === (group.find((other) => other.checked) || group[0]);
  })
  .sort((a, b) => (a.tabIndex > 0 ? a.tabIndex : Infinity) - (b.tabIndex > 0 ? b.tabIndex : Infinity));
}

/**
 * Marks an overlay that serves a control inside a trapped element but is mounted elsewhere — the
 * formatting toolbar over a caption. Focus may move into it without the trap pulling it back.
 */
export const FOCUS_TRAP_ATTACHED_ATTRIBUTE = 'data-focus-trap-attached';

/** Whether the focus is in `element` or nowhere at all: nothing else has taken it. */
export function isFocusWithinOrLost(element: HTMLElement, doc: Document = element.ownerDocument) {
  const focused = doc?.activeElement;
  return !focused || focused === doc.body || element.contains(focused);
}

/**
 * Gives the focus back to `element` if it fell nowhere — to the body, when the element was taken out of the page on its
 * way elsewhere or a control borrowed it — and the element is still in the page: nothing else has taken it then. With
 * no ring after a pointer, unless `options` say otherwise.
 */
export function refocusIfLost(element: HTMLElement, options: FocusOptions = isLastInputPointer() ? {focusVisible: false} : {}) {
  const doc = element?.ownerDocument;
  if(!element?.isConnected || (doc.activeElement && doc.activeElement !== doc.body)) return;
  element.focus({preventScroll: true, ...options});
}

// * how long an opener out of reach is waited for: the dialog's own overlay keeps it so till its fade ends
const REACH_WAIT = 1000;
const INERT_CHANGES: MutationObserverInit = {attributes: true, attributeFilter: ['inert']};

// * the focus a closed dialog owes its opener, out of reach yet, till it is paid or a dialog opened meanwhile takes it over
type OwedFocus = {opener: HTMLElement, dialog: HTMLElement, drop: () => void};
let owedFocus: OwedFocus;

/**
 * Gives the focus back to `opener` once nothing makes it inert, if nothing else has taken the focus by then. What makes
 * it inert is watched itself: it may move to another window meanwhile (Document PiP), the opener with it.
 */
function oweFocus(opener: HTMLElement, dialog: HTMLElement, inert: Element, options: FocusOptions) {
  owedFocus?.drop();
  const observer = new MutationObserver(() => {
    const stillInert = opener.closest('[inert]');
    if(stillInert) {
      observer.observe(stillInert, INERT_CHANGES);
      return;
    }

    owed.drop();
    refocusIfLost(opener, options);
  });
  const timeout = setTimeout(() => owed.drop(), REACH_WAIT);
  const owed: OwedFocus = owedFocus = {opener, dialog, drop: () => {
    observer.disconnect();
    clearTimeout(timeout);
    if(owedFocus === owed) owedFocus = undefined;
  }};
  observer.observe(inert, INERT_CHANGES);
}

/**
 * Where a dialog opened now gives the focus back: a dialog opened from the one that owes it (from its control while it
 * fades, or from nothing when it was hidden at once - the next question of a chain) takes the debt over.
 */
function takeOwedFocus(restoreTo: HTMLElement, doc: Document) {
  if(!owedFocus || (restoreTo && restoreTo !== doc.body && !owedFocus.dialog.contains(restoreTo))) {
    return restoreTo;
  }

  const {opener} = owedFocus;
  owedFocus.drop();
  return opener;
}

export type FocusTrap = ReturnType<typeof createFocusTrap>;
type FocusScope = {element: HTMLElement, restoreTo?: HTMLElement};
const documentTraps = new WeakMap<Document, FocusScope[]>();

/**
 * Keeps keyboard focus inside `element` while active — Tab / Shift+Tab wrap
 * around its focusable children. `isActive` lets callers (e.g. stacked popups)
 * keep only the topmost trap live. `deactivate` restores the prior focus.
 */
export default function createFocusTrap(element: HTMLElement, isActive: () => boolean = () => true) {
  let activeDocument: Document;
  let stopFollowingWindow: () => void;
  // opened with a pointer: the focus goes back without a ring, however it is closed
  let restoreOptions: FocusOptions;
  const token: FocusScope = {element};
  const isTopmost = () => {
    const stack = documentTraps.get(activeDocument);
    return isActive() && stack?.[stack.length - 1] === token;
  };

  const focusInside = () => {
    if(!element.hasAttribute('tabindex')) element.tabIndex = -1;
    (getFocusableElements(element)[0] || element).focus();
  };

  const onFocusIn = (event: FocusEvent) => {
    const target = event.target as Element;
    if(
      isTopmost() &&
      !element.contains(target) &&
      !target.closest?.(`[${FOCUS_TRAP_ATTACHED_ATTRIBUTE}]`)
    ) focusInside();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if(e.key !== 'Tab' || e.defaultPrevented || !isTopmost()) {
      return;
    }

    const focusable = getFocusableElements(element);
    if(!focusable.length) {
      e.preventDefault();
      focusInside();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = activeDocument.activeElement as HTMLElement;

    if(e.shiftKey) {
      if(active === first || !element.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if(active === last || !element.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  };

  const bindDocument = (doc: Document) => {
    if(activeDocument === doc) return;
    const focused = activeDocument?.activeElement as HTMLElement;
    const oldStack = documentTraps.get(activeDocument);
    const index = oldStack?.indexOf(token) ?? -1;
    if(index !== -1) oldStack.splice(index, 1);
    activeDocument?.removeEventListener('keydown', onKeyDown, true);
    activeDocument?.removeEventListener('focusin', onFocusIn);
    activeDocument = doc;
    const stack = documentTraps.get(doc) || [];
    stack.push(token);
    documentTraps.set(doc, stack);
    doc.addEventListener('keydown', onKeyDown, true);
    doc.addEventListener('focusin', onFocusIn);
    // setAppWindow runs before the synchronous DOM adoption. Restore after the
    // move, keeping the same control when the entire open dialog changes realm.
    if(focused) queueMicrotask(() => {
      if(activeDocument !== doc || !isTopmost() || element.ownerDocument !== doc) return;
      if(element.contains(focused)) focused.focus();
      else if(!element.contains(doc.activeElement)) focusInside();
    });
  };

  const trap = {
    activate(restoreTo?: HTMLElement, initialFocus?: HTMLElement) {
      // without the a11y layer nothing is trapped, focused or restored
      if(!Modes.a11y) return;
      if(activeDocument) trap.deactivate(false);
      const doc = element.ownerDocument || document;
      token.restoreTo = takeOwedFocus(restoreTo || doc.activeElement as HTMLElement, doc);
      restoreOptions = {preventScroll: true, ...(isLastInputPointer() && {focusVisible: false})};
      bindDocument(doc);
      stopFollowingWindow = onAppWindowChange((win, prev) => {
        if(activeDocument === prev.document) bindDocument(win.document);
      });
      if(!element.hasAttribute('tabindex')) element.tabIndex = -1;

      if(!element.contains(activeDocument.activeElement)) {
        if(initialFocus) initialFocus.focus();
        else focusInside();
      }
    },
    deactivate(restoreFocus = true) {
      stopFollowingWindow?.();
      stopFollowingWindow = undefined;
      const stack = documentTraps.get(activeDocument);
      const wasTopmost = stack?.[stack.length - 1] === token;
      const index = stack?.indexOf(token) ?? -1;
      if(index !== -1 && restoreFocus) {
        // A menu action can close its parent dialog before closing the menu.
        // Forward restoration past that disappearing dialog instead of focusing
        // a button in its closing animation.
        stack.slice(index + 1).forEach((scope) => {
          if(element.contains(scope.restoreTo)) scope.restoreTo = token.restoreTo;
        });
      }
      if(index !== -1) stack.splice(index, 1);
      activeDocument?.removeEventListener('keydown', onKeyDown, true);
      activeDocument?.removeEventListener('focusin', onFocusIn);
      // As a closing <dialog> does it: only when the focus is still here to give back (an action
      // may have sent it somewhere on purpose), and without scrolling — the opener is where it was
      // left, and a message bubble half out of view would otherwise drag the chat along with it.
      if(restoreFocus && wasTopmost && isFocusWithinOrLost(element, activeDocument) && token.restoreTo?.isConnected && token.restoreTo.focus) {
        token.restoreTo.focus(restoreOptions);
        // * an opener out of reach takes it once it is back: the in-app browser's page is inert under a popup's
        // * overlay, which goes only with the popup's fade
        const inert = activeDocument.activeElement !== token.restoreTo && token.restoreTo.closest('[inert]');
        if(inert) oweFocus(token.restoreTo, element, inert, restoreOptions);
      }
      const parent = stack?.[stack.length - 1]?.element;
      if(restoreFocus && wasTopmost && parent) {
        const doc = activeDocument;
        const restoreParentFocus = () => {
          const scopes = documentTraps.get(doc);
          if(scopes?.[scopes.length - 1]?.element === parent && !parent.contains(doc.activeElement)) {
            (getFocusableElements(parent)[0] || parent).focus(restoreOptions);
          }
        };
        restoreParentFocus();
        // Component cleanup can close the menu just before removing its opener.
        queueMicrotask(restoreParentFocus);
      }

      token.restoreTo = undefined;
      activeDocument = undefined;
    }
  };
  return trap;
}
