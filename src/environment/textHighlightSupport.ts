/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

const IS_TEXT_HIGHLIGHT_SUPPORTED = typeof CSS !== 'undefined' &&
  'highlights' in CSS &&
  typeof Highlight === 'function';

export default IS_TEXT_HIGHLIGHT_SUPPORTED;
