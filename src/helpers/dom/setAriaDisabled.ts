/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export default function setAriaDisabled(element: Element, disabled: boolean) {
  if(disabled) element.setAttribute('aria-disabled', 'true');
  else element.removeAttribute('aria-disabled');
}
