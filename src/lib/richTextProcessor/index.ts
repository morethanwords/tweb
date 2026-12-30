/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import emojiRegExp from '@vendor/emoji/regex';
import {MessageEntity} from '@layer';

export const ALPHA_CHARS_REG_EXP = 'a-z' +
  '\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u00ff' +
  '\\u0100-\\u024f' +
  '\\u0253\\u0254\\u0256\\u0257\\u0259\\u025b\\u0263\\u0268\\u026f\\u0272\\u0289\\u028b' +
  '\\u02bb' +
  '\\u0300-\\u036f' +
  '\\u1e00-\\u1eff' +
  '\\u0400-\\u04ff\\u0500-\\u0527' +
  '\\u2de0-\\u2dff\\ua640-\\ua69f' +
  '\\u0591-\\u05bf\\u05c1-\\u05c2\\u05c4-\\u05c5\\u05c7' +
  '\\u05d0-\\u05ea\\u05f0-\\u05f4' +
  '\\ufb1d-\\ufb28\\ufb2a-\\ufb36\\ufb38-\\ufb3c\\ufb3e\\ufb40-\\ufb41' +
  '\\ufb43-\\ufb44\\ufb46-\\ufb4f' +
  '\\u0610-\\u061a\\u0620-\\u065f\\u066e-\\u06d3\\u06d5-\\u06dc' +
  '\\u06de-\\u06e8\\u06ea-\\u06ef\\u06fa-\\u06fc\\u06ff' +
  '\\u0750-\\u077f\\u08a0\\u08a2-\\u08ac\\u08e4-\\u08fe' +
  '\\ufb50-\\ufbb1\\ufbd3-\\ufd3d\\ufd50-\\ufd8f\\ufd92-\\ufdc7\\ufdf0-\\ufdfb' +
  '\\ufe70-\\ufe74\\ufe76-\\ufefc' +
  '\\u200c' +
  '\\u0e01-\\u0e3a\\u0e40-\\u0e4e' +
  '\\u1100-\\u11ff\\u3130-\\u3185\\uA960-\\uA97F\\uAC00-\\uD7AF\\uD7B0-\\uD7FF' +
  '\\u3003\\u3005\\u303b' +
  '\\uff21-\\uff3a\\uff41-\\uff5a' +
  '\\uff66-\\uff9f' +
  '\\uffa1-\\uffdc';
export const ALPHA_NUMERIC_REG_EXP = '0-9\_' + ALPHA_CHARS_REG_EXP;
export const DOMAIN_ADD_CHARS = '\u00b7';
// Based on Regular Expression for URL validation by Diego Perini
export const URL_ALPHANUMERIC_REG_EXP_PART = '[' + ALPHA_CHARS_REG_EXP + '0-9]';
export const URL_PROTOCOL_REG_EXP_PART = '((?:https?|ftp)://|mailto:)?';
// Through the port only. urlWithPath reads the rest up to a separator or unmatched closing bracket.
export const URL_REG_EXP = URL_PROTOCOL_REG_EXP_PART +
  '(?:(?!\\.)[' + ALPHA_NUMERIC_REG_EXP + '+.-]{1,64}(?::' + URL_ALPHANUMERIC_REG_EXP_PART + '{0,64})?@)?' +
  '(?:' +
  '(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])(?:\\.(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])){3}' +
  '|' +
  URL_ALPHANUMERIC_REG_EXP_PART + '[' + ALPHA_CHARS_REG_EXP + DOMAIN_ADD_CHARS + '0-9\-]{0,64}' +
  '(?:\\.' + URL_ALPHANUMERIC_REG_EXP_PART + '[' + ALPHA_CHARS_REG_EXP + DOMAIN_ADD_CHARS + '0-9\-]{0,64}){0,10}' +
  '(?:\\.(xn--[0-9a-z]{2,16}|[' + ALPHA_CHARS_REG_EXP + ']{2,24}))' +
  ')' +
  '(?::\\d{2,5})?';
export const URL_PROTOCOL_REG_EXP = new RegExp('^' + URL_PROTOCOL_REG_EXP_PART.slice(0, -1), 'i');
const STARTS_WITH_HOST = new RegExp(String.raw`^(?![^/?#]*@)` + URL_REG_EXP.slice(URL_PROTOCOL_REG_EXP_PART.length), 'i');
/** The address of `[text](address)` with no scheme is one of a site, and not the argument of `callbacks[i](event.target)` */
export const isMarkdownSite = (before: string, address: string) => STARTS_WITH_HOST.test(address) && !/[\p{L}\p{N}_)\]]$/u.test(before.slice(-2));
export const USERNAME_REG_EXP = '[a-zA-Z\\d_]{5,32}';
export const TIMESTAMP_REG_EXP = /(?:^|[\s()[\]",.-])((?:(\d{1,2}):(?:[0-5]?[0-9])|(?:\d{1,2}|\d{3,})):(?:[0-5][0-9]))(?=$|[\s()[\]",.+-])/.source;
export const BOT_COMMAND_REG_EXP = '\\/([a-zA-Z\\d_]{1,32})(?:@(' + USERNAME_REG_EXP + '))?(\\b|$)';
const TAG_REG_EXP = '(?:#[' + ALPHA_NUMERIC_REG_EXP + ']{2,64}|\\$[A-Z]{1,8}(?![A-Z\\d_]))(?:@' + USERNAME_REG_EXP + ')?';
export const FULL_REG_EXP = new RegExp('(^| )(@)(' + USERNAME_REG_EXP + ')|(' + URL_REG_EXP + ')|(\\n)|(' + emojiRegExp + ')|(^|[\\s\\(\\]])(' + TAG_REG_EXP + ')|(^|\\s)' + BOT_COMMAND_REG_EXP + '|' + TIMESTAMP_REG_EXP + '', 'i');
// A custom emoji stands over one emoji only; a stray U+FE0F after an emoji that already has the emoji look (`😀️`) still leaves it one.
export const SINGLE_EMOJI_REG_EXP = new RegExp(`^(?:${emojiRegExp})\\ufe0f?$`);

// Keep joiners and variation selectors for glyph shaping. LRM, RLM and ALM can remain in LTR-isolated URLs.
const INVISIBLE_CHARACTER = '(?![\\p{Join_Control}\\p{Variation_Selector}\\u200e\\u200f\\u061c])[\\p{Cc}\\p{Cf}\\p{Default_Ignorable_Code_Point}]';

export const INVISIBLE_CHARACTER_REG_EXP = new RegExp(INVISIBLE_CHARACTER, 'u');

export const BLANK_CHARACTER_REG_EXP = new RegExp('[\\s\\u2800]|' + INVISIBLE_CHARACTER, 'u');

export const EMAIL_REG_EXP = /^(([^<>()[\]\\.,;:\s@\"]+(\.[^<>()[\]\\.,;:\s@\"]+)*)|(\".+\"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/;
// tdesktop's separators (lib_ui text_entity.cpp), next to which a marker opens and closes, so that `(**a**)` is formatted
// and `a**b**c` is not. Without the marker characters it adds for some markers (`*`, `` ` ``, `~`): next to them a run of
// markers would be read in another place.
const MARKDOWN_SEPARATOR = String.raw`[\s\x01.,:;<>|'"\[\]{}!?%^()\-+=\u00ab\u00bb\u201c\u201d\u2018\u2019\u2026]`;
// Its `/` is one only right between markers and their text (`**yes**/**no**`), a word for `**`, and never for `__`: paths,
// globs and comments keep their characters (`src/__tests__/a.ts`, `src/**/*.ts, test/**/*.ts`, `/** a */`).
const MARKDOWN_SLASH_MARKER = String.raw`(?:\x60|~~|\|\|)`;
const MARKDOWN_BEFORE_MARKER = String.raw`(?:${MARKDOWN_SEPARATOR}|\/(?=${MARKDOWN_SLASH_MARKER}(?![\s\/])|\*\*(?!${MARKDOWN_SEPARATOR}|[\/*])))`;
const MARKDOWN_AFTER_MARKER = String.raw`(?:${MARKDOWN_SEPARATOR}|(?<=[^\/]${MARKDOWN_SLASH_MARKER}|(?!${MARKDOWN_SEPARATOR}|\/).\*\*)\/)`;
// where a marker opens: at an edge, or right behind others that open there (`**||a|| b**`), no more than there are kinds
// of them: a run of asterisks is looked back through from each
export const MARKDOWN_OPENING = String.raw`(?<=(?:^|${MARKDOWN_BEFORE_MARKER})(?:\*\*|__|~~|_-_|\|\|){0,5})`;
const MARKDOWN_LINK_ADDRESS = String.raw`(?:[^()\n]|\([^()\n]*\))+`;
// `[text](address)`: a pair of brackets in the text, of parentheses in the address
export const MARKDOWN_LINK = String.raw`\[((?:[^\[\]\n]|\[[^\[\]\n]*\])+)\]\((${MARKDOWN_LINK_ADDRESS})\)`;
// The text between two markers, with no other opening one in it: with anything allowed, a line is rescanned from every
// opening in it (24000 `[` and `](` took minutes). A code span and a link's address are one piece of it each, whatever
// markers they hold. Between two `__`, nor `__/__`, which joins a path's names (`__tests__/__mocks__`).
export const markdownText = (marker: string) => {
  const piece = String.raw`(?!${marker})(?:(?<=^|\s)\x60{3}[^\n]+?\x60{3}|${MARKDOWN_OPENING}\x60[^\x60\n]+\x60|\]\(${MARKDOWN_LINK_ADDRESS}\))`;
  const opening = String.raw`(?=${marker})${MARKDOWN_OPENING}(?<!${marker})${marker}(?!${MARKDOWN_AFTER_MARKER}|$)`;
  return String.raw`((?:${piece}|(?!${piece}|${opening}|(?=_)${marker}\/${marker})[^\n])+?)`;
};
// An address from its `://` or the end of its host (a domain or an IP, its port) on, up to a space, a bracket that is not
// of a pair in it, or a link right behind it: the markers in it are its own, as in tdesktop (`https://example.com/__init__.py`)
const MARKDOWN_ADDRESS_START = String.raw`(?::\/\/|(?:\.[A-Z${ALPHA_CHARS_REG_EXP}]{2,24}|(?:\.\d{1,3}){3})(?::\d{2,5})?[\/?#])`;
export const MARKDOWN_ADDRESS = String.raw`${MARKDOWN_ADDRESS_START}(?:[^\s\x01\[()<>]|\([^\s()]*\)|\[(?![^\[\]\n]*\]\())*`;
// `__` that an address goes on after is the address's (`__see https://a.com/b__-c__`)
const NOT_IN_ADDRESS = String.raw`(?<!${MARKDOWN_ADDRESS}__(?=[\-.=&?%+:#][^\s_]))`;
// A link goes before the markers, which its brackets are an edge for (`[**a**](b)`, `**a**[b](c)`).
export const MARKDOWN_REG_EXP = new RegExp(
  /(^|\s|\n)(````?)((?:(?![\s\x01.,:?!;)]```(?!`?(?:[\s.,:?!;]|$)))[\s\S])+?)(````?)([\s\n\.,:?!;]|$)/.source +
  `|(${MARKDOWN_LINK})` +
  String.raw`|(^|${MARKDOWN_BEFORE_MARKER})((?!\x60{3})${MARKDOWN_SLASH_MARKER}|\*\*|__|_-_)${markdownText('\\10')}\10${NOT_IN_ADDRESS}(\x01|(?=\[|${MARKDOWN_AFTER_MARKER})|$)` +
  `|${MARKDOWN_ADDRESS}`,
  'm'
);
// Markers that mark nothing: `**` with one more asterisk beside it, as in tdesktop (a masked number, `***-**-12`), and the
// mask's next one, which the marker of the bold text typed after it would close (`***-**-12 **a**`); globs'
// (`**/.git/**`, `**/*.ts, **/*.js`); and operators, the first with spaces on both sides and the next with something
// after it on the line (`a || b || c`, `a || b ||(c)`): a spoiler that ends the line, a space after it or not, is one.
export const isMarkdownOperator = (marker: string, before: string, text: string, after: string) => (
  marker === '**' ? /\*(?:\*-+)?$/.test(before) || /^\*|\*$|^\/(?:\*|.*[\s,;|("'[{/]$)/.test(text) :
  marker === '||' && /[^\S\n]$/.test(before) && /^\s/.test(text) && (
    /\s$/.test(text) && /^[^\S\n]+\S/.test(after) || /^[^\s.,:;!?)\]}\u00bb\u201d\u2019\u2026]/.test(after)
  )
);
export const SITE_HASHTAGS: {[siteName: string]: string} = {
  'Telegram': 'tg://search_hashtag?hashtag={1}',
  'Twitter': 'https://twitter.com/hashtag/{1}',
  'Instagram': 'https://instagram.com/explore/tags/{1}/',
  'Google Plus': 'https://plus.google.com/explore/{1}'
};

export const MARKDOWN_ENTITIES: {[markdown: string]: MessageEntity['_']} = {
  '`': 'messageEntityCode',
  '``': 'messageEntityPre',
  '**': 'messageEntityBold',
  '__': 'messageEntityItalic',
  '~~': 'messageEntityStrike',
  '_-_': 'messageEntityUnderline',
  '||': 'messageEntitySpoiler'
};

export const MARKDOWN_ENTITIES_TYPES = new Set(Object.values(MARKDOWN_ENTITIES));

export const SINGLE_ENTITIES: Set<MessageEntity['_']> = new Set([
  'messageEntityPre',
  'messageEntityCode',
  'messageEntityFormattedDate'
]);
export const PASS_CONFLICTING_ENTITIES: Set<MessageEntity['_']> = new Set([
  'messageEntityEmoji',
  'messageEntityLinebreak',
  'messageEntityCaret'
]);
export const PASS_SINGLE_CONFLICTING_ENTITIES = new Set(PASS_CONFLICTING_ENTITIES);
export const PASS_SINGLE_CONFLICTING_ENTITIES_WITH_QUOTE = new Set<MessageEntity['_']>([
  'messageEntityCode',
  'messageEntityFormattedDate'
]);
for(const i in MARKDOWN_ENTITIES) {
  PASS_CONFLICTING_ENTITIES.add(MARKDOWN_ENTITIES[i]);
}

export const PHONE_NUMBER_REG_EXP = /^\+\d+$/;

export const LOCAL_ENTITIES = new Set<MessageEntity['_']>([
  'messageEntityLinebreak',
  'messageEntityCaret',
  'messageEntityHighlight',
  'messageEntityBotCommand',
  'messageEntityTimestamp',
  'messageEntityIcon'
]);
