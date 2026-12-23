/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import Modes from '@config/modes';

// Which keys activate is not a detail to pick by convenience. A button answers
// to Enter AND Space; a link answers to Enter alone, because on a link Space
// belongs to the scroll. Give a link Space and you take a page-down away from
// whoever is reading the list it sits in.
function activateOn(keys: string[], e: KeyboardEvent, element: HTMLElement) {
  if(Modes.a11y && keys.includes(e.key) && !e.repeat && !e.defaultPrevented && !e.isComposing &&
    e.target === element && !element.matches('button, input, select, textarea, a[href], [disabled], [aria-disabled="true"]')) {
    e.preventDefault();
    element.click();
  }
}

export default function buttonKeyDown(e: KeyboardEvent, element = e.currentTarget as HTMLElement) {
  activateOn(['Enter', ' '], e, element);
}

export function linkKeyDown(e: KeyboardEvent, element = e.currentTarget as HTMLElement) {
  activateOn(['Enter'], e, element);
}
