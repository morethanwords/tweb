/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export default function setMenuItemChecked(element: Element, checked: boolean) {
  element.setAttribute('role', 'menuitemcheckbox');
  element.setAttribute('aria-checked', '' + checked);
}
