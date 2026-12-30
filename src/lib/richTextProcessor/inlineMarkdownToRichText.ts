/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {MessageEntity, RichText} from '@layer';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import sortEntities from '@lib/richTextProcessor/sortEntities';
import {encodeInlineMath} from '@helpers/math/mathMarker';
import escapeRegExp from '@helpers/string/escapeRegExp';
import anchorHref from '@lib/richTextProcessor/anchorHref';

// Escapes become Private Use Area placeholders, one per escapable char, so the emphasis regexes and parseMarkdown do not read them as delimiters.
const ESCAPABLE = '\\*_`[]<>~|()#+-=!.';
const ESCAPABLE_RE = new RegExp(`[${escapeRegExp(ESCAPABLE)}]`, 'g');
const ESCAPED_RE = new RegExp(String.raw`\\(${ESCAPABLE_RE.source})`, 'g');
const ESC_PUA_BASE = 0xE000;
const ESC_PUA_RE = new RegExp(
  '[' + String.fromCharCode(ESC_PUA_BASE) + '-' + String.fromCharCode(ESC_PUA_BASE + ESCAPABLE.length - 1) + ']',
  'g'
);
const escapePlaceholder = (ch: string) => String.fromCharCode(ESC_PUA_BASE + ESCAPABLE.indexOf(ch));
const SOH = '\x01';
// A dedicated sentinel, not `[N](#fn-N)`: parseMarkdown would make a link entity that severs the pair.
const FN_SENTINEL = '\x03';
const SUP_SENTINEL = '\x04';
const SUB_SENTINEL = '\x06';
const MARK_SENTINEL = '\x07';

const SENTINEL_TYPE: Record<string, 'textSuperscript' | 'textSubscript' | 'textMarked'> = {
  [SUP_SENTINEL]: 'textSuperscript',
  [SUB_SENTINEL]: 'textSubscript',
  [MARK_SENTINEL]: 'textMarked'
};

const SENTINEL_RE = /([\x03\x04\x06\x07])([^\x03\x04\x06\x07]+?)\1/g;
const INLINE_MATH_RE = /(?<!\\|\$)\$(?!\s|\$)([^$\n]+?)(?<!\s)\$(?!\$)/g;

// a character after an odd run of backslashes is escaped
export function isEscaped(text: string, at: number) {
  let slashes = 0;
  while(text[at - 1 - slashes] === '\\') ++slashes;
  return slashes % 2 === 1;
}

// each opening delimiter with its closing one on the same line, escapes skipped
export function matchPairs(text: string, opening: string, closing: string, inCode?: (at: number) => boolean) {
  const closes = new Map<number, number>();
  const open: number[] = [];
  for(let i = 0; i < text.length; ++i) {
    const ch = text[i];
    if(ch === '\\' && i + 1 < text.length && text[i + 1] !== '\n') ++i;
    else if(ch === '\n') open.length = 0;
    else if(inCode?.(i)) continue;
    else if(ch === opening) open.push(i);
    else if(ch === closing && open.length) closes.set(open.pop()!, i);
  }
  return closes;
}

export function findBacktickRun(text: string, from: number, length: number) {
  for(let i = text.indexOf('`', from); i !== -1; i = text.indexOf('`', i)) {
    let end = i;
    while(text[end] === '`') ++end;
    if(end - i === length) return i;
    i = end;
  }
  return -1;
}

export function forEachCodeSpan(
  text: string,
  onSpan: (start: number, end: number, markerLength: number) => void,
  skipLinkDestinations?: boolean
) {
  if(!text.includes('`')) return;
  const runs: Array<{start: number, end: number, scope: number}> = [];

  if(!skipLinkDestinations || !text.includes('](')) {
    for(let i = text.indexOf('`'); i !== -1;) {
      let end = i;
      while(text[end] === '`') ++end;
      runs.push({start: i, end, scope: 0});
      i = text.indexOf('`', end);
    }
  } else {
    const closeParens = matchPairs(text, '(', ')');
    const brackets: Array<{pos: number, runStart: number}> = [];
    const unscoped: number[] = [];
    let nextScope = 0;
    for(let i = 0; i < text.length;) {
      const ch = text[i];
      // Do not skip `\`` here: backslashes inside a code span do not escape closing backticks.
      if(ch === '\\' && i + 1 < text.length && text[i + 1] !== '\n' && text[i + 1] !== '`') {
        i += 2;
        continue;
      }
      if(ch === '\n') {
        brackets.length = 0;
        ++i;
        continue;
      }
      if(ch === '`') {
        let end = i;
        while(text[end] === '`') ++end;
        unscoped.push(runs.length);
        runs.push({start: i, end, scope: 0});
        i = end;
        continue;
      }
      if(ch === '[') {
        brackets.push({pos: i, runStart: runs.length});
      } else if(ch === ']' && brackets.length > 0) {
        const {pos: open, runStart} = brackets.pop()!;
        if(i > open + 1 && text[i + 1] === '(') {
          const close = closeParens.get(i + 1);
          if(close !== undefined && close > i + 2) {
            // Isolate backticks inside a link label from surrounding prose so unmatched ones cannot consume later code spans.
            if(unscoped.length && unscoped[unscoped.length - 1] >= runStart) {
              const scope = ++nextScope;
              while(unscoped.length && unscoped[unscoped.length - 1] >= runStart) {
                runs[unscoped.pop()!].scope = scope;
              }
            }
            i = close + 1;
            continue;
          }
        }
      }
      ++i;
    }
  }

  const byKey = new Map<string, number[]>();
  for(let idx = 0; idx < runs.length; ++idx) {
    const run = runs[idx];
    const key = `${run.scope}:${run.end - run.start}`;
    let list = byKey.get(key);
    if(!list) byKey.set(key, list = []);
    list.push(idx);
  }

  const cursor = new Map<string, number>();
  for(let r = 0; r < runs.length;) {
    const {start, end, scope} = runs[r];
    const openStart = isEscaped(text, start) ? start + 1 : start;
    const length = end - openStart;
    if(length > 0) {
      const key = `${scope}:${length}`;
      const list = byKey.get(key);
      if(list) {
        let k = cursor.get(key) ?? 0;
        while(k < list.length && list[k] <= r) ++k;
        cursor.set(key, k);
        if(k < list.length) {
          const closeIdx = list[k];
          onSpan(openStart, runs[closeIdx].end, length);
          r = closeIdx + 1;
          continue;
        }
      }
    }
    ++r;
  }
}

// Encode LaTeX outside backtick code spans before escape and emphasis parsing can change its source.
function encodeInlineMathOutsideCode(s: string): string {
  if(!s.includes('$')) return s;
  if(!s.includes('`')) return s.replace(INLINE_MATH_RE, (_full, src) => encodeInlineMath(src));
  let out = '';
  let last = 0;
  forEachCodeSpan(s, (start, end) => {
    out += s.slice(last, start).replace(INLINE_MATH_RE, (_full, src) => encodeInlineMath(src));
    out += s.slice(start, end);
    last = end;
  }, true);
  return last ?
    out + s.slice(last).replace(INLINE_MATH_RE, (_full, src) => encodeInlineMath(src)) :
    s.replace(INLINE_MATH_RE, (_full, src) => encodeInlineMath(src));
}

// Code is shown as written: its characters go as escaped ones, which no pass after reads.
function escapeCode(s: string): string {
  let out = '';
  let last = 0;
  forEachCodeSpan(s, (start, end, markerLength) => {
    const from = start + markerLength, to = end - markerLength;
    out += s.slice(last, from) + s.slice(from, to).replace(ESCAPABLE_RE, escapePlaceholder);
    last = to;
  }, true);
  return out + s.slice(last);
}

const CONVERTIBLE = new Set<MessageEntity['_']>([
  'messageEntityBold',
  'messageEntityItalic',
  'messageEntityUnderline',
  'messageEntityStrike',
  'messageEntityCode',
  'messageEntityPre',
  'messageEntityTextUrl',
  'messageEntityUrl',
  'messageEntityEmail',
  'messageEntityPhone',
  'messageEntityHighlight',
  'messageEntityAnchor',
  'messageEntitySubscript',
  'messageEntitySuperscript'
]);

/** The text up to the end of its last `closing`: past it no pair can close, and each opening one left there would read the text to its end */
export function sliceToLast(text: string, closing: RegExp): string {
  let end = 0;
  for(const m of text.matchAll(closing)) end = m.index + m[0].length;
  return text.slice(0, end);
}

function replacePairs(text: string, pair: RegExp, closing: RegExp, replacement: string): string {
  const closed = sliceToLast(text, closing);
  return closed.replace(pair, replacement) + text.slice(closed.length);
}

export function stripComments(text: string): string {
  return replacePairs(text, /<!--[\s\S]*?-->/g, /-->/g, '');
}

// No bare `[` inside the brackets: with it each of a row of them would read the line to its end. An escaped one is text and opens nothing.
const BRACKETS = /(?<!\\)\[((?:\\[[\]]|[^[\]\n])+)\]/.source;
const FOOTNOTE_RE = /\[\^([^[\]\n]+)\]/g;
const REFERENCE_RE = new RegExp(BRACKETS + /\[([^[\]\n]+)\]/.source, 'g');
const TITLED_LINK_RE = new RegExp(BRACKETS + /\(\s*((?:\\[()]|\\(?![()])|[^\s()\\]|\((?:\\[()]|\\(?![()])|[^\s()\\])*\))+)\s+"[^"]*"\s*\)/.source, 'g');

function preprocess(raw: string, refs?: Map<string, string>, footnoteNumbers?: Map<string, number>): string {
  let s = stripComments(raw);
  s = escapeCode(s);
  s = s.replace(/<br\s*\/?>/gi, '\n');

  s = replacePairs(s, /<sub\b[^<>]*>([\s\S]*?)<\/sub>/gi, /<\/sub>/gi, `${SUB_SENTINEL}$1${SUB_SENTINEL}`);
  s = replacePairs(s, /<sup\b[^<>]*>([\s\S]*?)<\/sup>/gi, /<\/sup>/gi, `${SUP_SENTINEL}$1${SUP_SENTINEL}`);
  s = replacePairs(s, /<mark\b[^<>]*>([\s\S]*?)<\/mark>/gi, /<\/mark>/gi, `${MARK_SENTINEL}$1${MARK_SENTINEL}`);

  s = s.replace(/<\/?(div|details|summary|p|span)\b[^<>]*>/gi, '');

  s = s.replace(/<(https?:\/\/[^\s<>]+)>/g, '[$1]($1)');
  s = s.replace(/<([\w.+-]+@[\w.-]+\.\w+)>/g, '[$1](mailto:$1)');

  s = s.replace(FOOTNOTE_RE, (_full, id) => {
    const n = footnoteNumbers?.get(cleanup(id));
    return n !== undefined ? FN_SENTINEL + n + FN_SENTINEL : SUP_SENTINEL + id + SUP_SENTINEL;
  });

  if(refs && refs.size > 0) {
    s = s.replace(REFERENCE_RE, (full, text, id) => {
      const url = refs.get(cleanup(id).toLowerCase());
      return url ? `[${text}](${url})` : full;
    });
  }

  s = s.replace(TITLED_LINK_RE, '[$1]($2)');

  s = encodeInlineMathOutsideCode(s);

  s = s.replace(ESCAPED_RE, (_full, ch) => escapePlaceholder(ch));

  // Must run before single `__X__` so the inserted inner `__` markers stay paired.
  const tripleReplacement = `${SOH}**${SOH}__${SOH}$1${SOH}__${SOH}**${SOH}`;
  s = s.replace(/___([^\n_\x00\x01]+?)___/g, tripleReplacement);
  s = s.replace(/\*\*\*(?!\s)([^\n*\x00\x01]+?)(?<!\s)\*\*\*/g, tripleReplacement);

  s = s.replace(/__([^\n_\x00\x01]+?)__/g, `${SOH}**$1**${SOH}`);

  // At either edge of bold, the other two stars belong to the outer span (`**a *b***`, `***a* b**`).
  s = s.replace(/(?<![*\\\x00\x01])(\*\*)?\*(?![\s*\x00\x01])([^\n*\x00\x01]+?)(?<![\s\x00\x01])\*(\*\*)?(?![*\x00\x01])/g, `$1${SOH}__$2__${SOH}$3`);

  s = s.replace(/(?<![_\\\w\x00\x01])_(?![_\s\x00\x01])([^\n_\x00\x01]+?)(?<![\s\x00\x01])_(?![_\w\x00\x01])/g, `${SOH}__$1__${SOH}`);

  // After the emphasis passes, so `*` / `_` inside is already converted.
  s = replacePairs(s, /<(?:strong|b)\b[^<>]*>([\s\S]*?)<\/(?:strong|b)>/gi, /<\/(?:strong|b)>/gi, `${SOH}**$1**${SOH}`);
  s = replacePairs(s, /<(?:em|i)\b[^<>]*>([\s\S]*?)<\/(?:em|i)>/gi, /<\/(?:em|i)>/gi, `${SOH}__$1__${SOH}`);
  s = replacePairs(s, /<u\b[^<>]*>([\s\S]*?)<\/u>/gi, /<\/u>/gi, `${SOH}_-_$1_-_${SOH}`);
  s = replacePairs(s, /<(?:s|strike|del)\b[^<>]*>([\s\S]*?)<\/(?:s|strike|del)>/gi, /<\/(?:s|strike|del)>/gi, `${SOH}~~$1~~${SOH}`);

  return s;
}

function cleanup(s: string): string {
  if(!s) return s;
  s = s.replace(/\x01/g, '');
  s = s.replace(ESC_PUA_RE, (ch) => ESCAPABLE[ch.charCodeAt(0) - ESC_PUA_BASE]);
  return s;
}

function plain(s: string): RichText {
  return s ? {_: 'textPlain', text: s} : {_: 'textEmpty'};
}

function wrapEntity(entity: MessageEntity, sourceText: string, inner: RichText): RichText {
  switch(entity._) {
    case 'messageEntityBold':
      return {_: 'textBold', text: inner};
    case 'messageEntityItalic':
      return {_: 'textItalic', text: inner};
    case 'messageEntityUnderline':
      return {_: 'textUnderline', text: inner};
    case 'messageEntityStrike':
      return {_: 'textStrike', text: inner};
    case 'messageEntityCode':
    case 'messageEntityPre':
      return {_: 'textFixed', text: inner};
    case 'messageEntityTextUrl':
      return {_: 'textUrl', text: inner, url: cleanup(entity.url), webpage_id: 0};
    case 'messageEntityUrl':
      return {_: 'textUrl', text: inner, url: cleanup(sourceText), webpage_id: 0};
    case 'messageEntityEmail':
      return {_: 'textEmail', text: inner, email: cleanup(sourceText)};
    case 'messageEntityPhone':
      return {_: 'textPhone', text: inner, phone: cleanup(sourceText)};
    case 'messageEntityHighlight':
      return {_: 'textMarked', text: inner};
    case 'messageEntityAnchor':
      return {_: 'textAnchor', text: inner, name: entity.name || ''};
    case 'messageEntitySubscript':
      return {_: 'textSubscript', text: inner};
    case 'messageEntitySuperscript':
      return {_: 'textSuperscript', text: inner};
    default:
      return inner;
  }
}

function buildSegment(text: string, entities: MessageEntity[], from: number, to: number): RichText {
  const parts: RichText[] = [];
  let cursor = from;
  let i = 0;
  while(i < entities.length) {
    const e = entities[i];
    const eStart = e.offset;
    const eLength = e.length;
    if(eStart === undefined || eLength === undefined) {
      ++i;
      continue;
    }
    const eEnd = eStart + eLength;
    if(eStart < cursor || eEnd > to) {
      ++i;
      continue;
    }

    if(eStart > cursor) {
      parts.push(plain(cleanup(text.slice(cursor, eStart))));
    }

    const children: MessageEntity[] = [];
    let j = i + 1;
    while(j < entities.length) {
      const c = entities[j];
      if(c.offset !== undefined && c.length !== undefined && c.offset >= eStart && c.offset + c.length <= eEnd) {
        children.push({...c, offset: c.offset - eStart});
        ++j;
      } else {
        break;
      }
    }

    const innerText = text.slice(eStart, eEnd);
    let inner: RichText;
    if(children.length > 0) {
      inner = buildSegment(innerText, children, 0, innerText.length);
    } else {
      inner = parseAndBuild(innerText);
    }

    parts.push(wrapEntity(e, innerText, inner));
    cursor = eEnd;
    i = j;
  }

  if(cursor < to) {
    parts.push(plain(cleanup(text.slice(cursor, to))));
  }

  if(parts.length === 0) return {_: 'textEmpty'};
  if(parts.length === 1) return parts[0];
  return {_: 'textConcat', texts: parts};
}

function parseAndBuild(text: string): RichText {
  if(!text) return {_: 'textEmpty'};
  // what is inside formatting is read below: here it may hold code, which a message's cannot
  const [t, entities] = parseMarkdown(text, [], true, null);
  const filtered = entities.filter((e) => CONVERTIBLE.has(e._));
  sortEntities(filtered);
  return buildSegment(t, filtered, 0, t.length);
}

function splitOnSentinels(text: string): RichText {
  const parts: RichText[] = [];
  let last = 0;
  // Formatting can split a sentinel pair across text nodes. Strip any orphaned control characters.
  const pushPlain = (s: string) => {
    s = s.replace(/[\x03\x04\x06\x07]/g, '');
    if(s) parts.push({_: 'textPlain', text: s});
  };
  for(const m of text.matchAll(SENTINEL_RE)) {
    const index = m.index!;
    if(index > last) {
      pushPlain(text.slice(last, index));
    }
    if(m[1] === FN_SENTINEL) {
      const n = m[2];
      parts.push({
        _: 'textAnchor',
        name: 'fnref-' + n,
        text: {
          _: 'textSuperscript',
          text: {_: 'textUrl', url: anchorHref('fn-' + n), text: {_: 'textPlain', text: n}, webpage_id: 0}
        }
      });
    } else {
      parts.push({_: SENTINEL_TYPE[m[1]], text: postProcessSentinels(parseAndBuild(m[2]))} as RichText);
    }
    last = index + m[0].length;
  }
  if(last < text.length) {
    pushPlain(text.slice(last));
  }
  if(parts.length === 0) return {_: 'textEmpty'};
  if(parts.length === 1) return parts[0];
  return {_: 'textConcat', texts: parts};
}

function postProcessSentinels(rt: RichText): RichText {
  switch(rt._) {
    case 'textPlain':
      if(/[\x03\x04\x06\x07]/.test(rt.text)) return splitOnSentinels(rt.text);
      return rt;
    case 'textConcat':
      return {_: 'textConcat', texts: rt.texts.map(postProcessSentinels)};
    case 'textBold':
    case 'textItalic':
    case 'textUnderline':
    case 'textStrike':
    case 'textFixed':
    case 'textMarked':
    case 'textSubscript':
    case 'textSuperscript':
    case 'textUrl':
    case 'textEmail':
    case 'textPhone':
    case 'textAnchor':
      return {...rt, text: postProcessSentinels(rt.text)};
    default:
      return rt;
  }
}

export default function inlineMarkdownToRichText(
  raw: string,
  refs?: Map<string, string>,
  footnoteNumbers?: Map<string, number>
): RichText {
  if(!raw) return {_: 'textEmpty'};
  const trimmed = preprocess(raw, refs, footnoteNumbers).trim();
  const built = parseAndBuild(trimmed);
  return postProcessSentinels(built);
}
