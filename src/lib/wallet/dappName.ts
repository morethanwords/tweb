/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {withoutBidiControls} from '@helpers/string/bidiControls';

/** the longest a connected app's name is shown, in UTF-16 units (tdesktop kNameLimit) */
export const DAPP_NAME_MAX_LENGTH = 64;

/** A connected app's name as shown (tdesktop Sanitize): on one line, without the marks that would turn the words around it, no longer than a name. */
export default function sanitizeDappName(name: string) {
  let result = withoutBidiControls((name || '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' '));
  if(result.length > DAPP_NAME_MAX_LENGTH) {
    result = result.slice(0, DAPP_NAME_MAX_LENGTH);
    if(/[\ud800-\udbff]$/.test(result)) result = result.slice(0, -1);
  }

  return result.trim();
}
