/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import Icon from '@components/icon';

export type SendGlyph = 'send' | 'schedule' | 'edit';

// * the plane is the Telegram logo, which is not mirrored anywhere else: as a send button it flies along the line
// * (`.icon-mirror`), not the clock or the check that take its place
const GLYPHS: {[type in SendGlyph]: [Icon, ...string[]]} = {
  send: ['logo', 'icon-mirror'],
  schedule: ['schedule'],
  edit: ['check']
};

/** the composer's send button's glyph of `type`: its own face, and the one the dictation's wave gathers into */
export function createSendGlyph(type: SendGlyph, ...classes: string[]) {
  const [icon, ...own] = GLYPHS[type];
  return Icon(icon, ...classes, ...own);
}
