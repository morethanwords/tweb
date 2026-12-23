/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import Modes from '@config/modes';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex^="-"])',
  '[contenteditable]:not([contenteditable="false"])'
].join(',');

/** A scrolling region is in the tab order only when its content cannot be reached another way (chat history, an article, plain text); a panel of controls already scrolls as Tab walks them, and a stop on the wrapper is an outlined layout element announcing nothing. Call once its content exists; a focusable region is named. */
export default function updateScrollRegionFocusable(container: HTMLElement, label?: string) {
  if(!container || !Modes.a11y) {
    return;
  }

  if(container.querySelector(FOCUSABLE_SELECTOR)) {
    container.removeAttribute('tabindex');
    container.removeAttribute('role');
    container.removeAttribute('aria-label');
    return;
  }

  container.tabIndex = 0;
  container.setAttribute('role', 'region');
  if(label) {
    container.setAttribute('aria-label', label);
  }
}
