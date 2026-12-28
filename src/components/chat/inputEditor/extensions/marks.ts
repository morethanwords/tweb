import {InputRule, Mark, getMarksBetween, getTextContentFromNodes, markPasteRule, mergeAttributes} from '@tiptap/core';
import type {Mark as ProseMirrorMark, MarkType} from '@tiptap/pm/model';
import {
  Bold,
  starPasteRegex as doubleStarPasteRegex,
  underscorePasteRegex as doubleUnderscorePasteRegex
} from '@tiptap/extension-bold';
import {Italic} from '@tiptap/extension-italic';
import {Strike} from '@tiptap/extension-strike';
import {Underline} from '@tiptap/extension-underline';
import classNames from '@helpers/string/classNames';
import escapeRegExp from '@helpers/string/escapeRegExp';
import {isAllowedLinkHref} from '@helpers/string/normalizeLinkUrl';
import {
  MARKDOWN_ADDRESS,
  MARKDOWN_LINK,
  MARKDOWN_OPENING,
  URL_PROTOCOL_REG_EXP_PART,
  URL_REG_EXP,
  isMarkdownOperator,
  markdownText
} from '@lib/richTextProcessor';
import {linkUrl} from '@components/chat/inputEditor/markdownPaste';
import {ruleAttribute} from '@components/chat/inputEditor/extensions/nodeViewHelpers';

// The marks' keys are Ctrl (Cmd on a Mac) and the letter, nothing more. Tiptap also binds the capital
// letter, which ProseMirror's keymap matches with Shift held — Ctrl+Shift+B is the browser's bookmarks bar,
// Ctrl+Shift+I its DevTools — and strikethrough to Ctrl+Shift+S, a screenshot in Firefox: strikethrough is
// Ctrl+S on a selection (handleMarkdownShortcut). A capital from Caps Lock still finds the lowercase binding
// by the key's code.

// Typed and pasted markdown is Telegram's, not CommonMark's: `**` is bold and `__` italic, as in
// every official client and in the parser a sent message goes through (MARKDOWN_ENTITIES), and a
// single `*` or `_` marks nothing. Tiptap's own rules read `__` as bold and `*` / `_` as italic.

/**
 * Text of these marks takes no Markdown typed or pasted into it: code has none, a code span would show through a
 * spoiler, and in a link or a mention it would take the address off its text.
 */
export const keepsMarkdownText = ({type}: ProseMirrorMark) => (
  type.spec.code || type.name === 'spoiler' || type.name === 'link' || type.name === 'mentionName'
);

// text of a mark this one cannot go on (a date), or may not, keeps the Markdown round it; bold goes round code
const refusesMark = (mark: ProseMirrorMark, type: MarkType) => (
  mark.type !== type && !mark.type.spec.code && (
    mark.type.excludes(type) ||
    type.spec.code && keepsMarkdownText(mark) ||
    type.name === 'link' && mark.type.name === 'mentionName'
  )
);

const ADDRESS_SO_FAR = new RegExp(MARKDOWN_ADDRESS + String.raw`(?:\([^\s()]*)?$`);
const LINK_ADDRESS_SO_FAR = /\]\((?:[^()\s]|\([^()\s]*\))*(?:\([^()\s]*)?$/;
const CLOSED_CODE = new RegExp(String.raw`(?<=^|\s)(\x60{3,})[\s\S]+?\1|${MARKDOWN_OPENING}\x60[^\x60\n]+\x60`, 'g');
const OPEN_FENCE = /(?<=^|\s)`{3}/;
const OPEN_CODE = new RegExp(String.raw`${MARKDOWN_OPENING}\x60(?!\x60)`);
// a fence is of any lines, inline code of one
const endsInCode = (text: string) => {
  const rest = text.replace(CLOSED_CODE, 'x');
  return OPEN_FENCE.test(rest) || OPEN_CODE.test(rest.slice(rest.lastIndexOf('\n') + 1));
};

/**
 * Applies the mark once its Markdown is typed to the end, `closer`: `pattern` finds the whole of it, the text in the
 * first group. Not Tiptap's markInputRule, which reads the text without its marks: here code is one word to the Markdown
 * round it, so bold goes round code, and in a spoiler or a link code is their text, as in pasted Markdown.
 */
function markdownInputRule(
  type: MarkType,
  closer: string,
  pattern: RegExp,
  // nothing leaves the text as typed; `typed` is all that is before `closer`
  getAttributes: (match: RegExpMatchArray, typed: string) => Record<string, any> | undefined
) {
  return new InputRule({
    find: (typed) => typed.endsWith(closer) ? {index: typed.length - closer.length, text: closer} : null,
    handler: ({state: {tr, doc, schema: {marks: {code}}, storedMarks, selection}, range: {from: end, to}, match: {input}}) => {
      if(end > to) return null;
      const $end = doc.resolve(end);
      const typing = storedMarks ?? selection.$from.marks();
      let typed = '';
      $end.parent.forEach((node, _offset, index) => {
        const has = (name: string, marks = node.marks) => marks.some((mark) => mark.type.name === name);
        // finished spoilers and links are words too: code that became their text may hold markers
        const isWord = has('code') || ['link', 'spoiler'].some((name) => has(name) && !has(name, typing));
        typed += node.type.name === 'hardBreak' ? '\n' : node.isText && !isWord ? node.text : 'x'.repeat(node.nodeSize);
        // what follows formatting is not in its word: a closing marker was between them
        const next = $end.parent.maybeChild(index + 1);
        if(next && node.marks.some((mark) => !mark.isInSet(next.marks))) typed = typed.slice(0, -1) + '\x01';
      });
      typed = typed.slice(0, $end.parentOffset);

      const match = (typed + closer).match(pattern);
      const attributes = match && getAttributes(match, typed);
      if(!attributes) return null;

      const start = $end.start() + match.index!;
      const textFrom = start + match[0].indexOf(match[1]), textTo = textFrom + match[1].length;
      // text that came at once with the closing marker, a keyboard's replacement, is not in the field yet
      const inField = getTextContentFromNodes($end, end - start) + closer;
      if(!input!.endsWith(inField.slice(-input!.length))) return null;
      // a link's address with code or an emoji in it is not read here as it is written
      if(!inField.endsWith(typed.slice(textTo - $end.start()) + closer)) return null;
      if(getMarksBetween(start, to, doc).some(({mark}) => refusesMark(mark, type))) return null;

      if(code && (type.name === 'spoiler' || type.name === 'link')) tr.removeMark(textFrom, textTo, code);
      tr.addMark(textFrom, textTo, type.create(attributes))
      .delete(textTo, to)
      .delete(start, textFrom)
      // what is typed next goes on as before the closing marker, not as the text's own end (`**a `b`** c`)
      .setStoredMarks(typing);
    }
  });
}

// a marker opens as in the sent message's parser (MARKDOWN_REG_EXP); before more of its characters (`***a***`) it is text,
// as in tdesktop
function markerInputRule(marker: string, type: MarkType) {
  const m = escapeRegExp(marker);
  // as isMarkdownOperator, before the text is known: `||` with spaces on both sides, which more may follow, or before
  // closing punctuation, as the closing one of such a pair (`|| 42 ||, `), and a glob's `**`
  const notOperator = marker === '||' ?
    String.raw`(?<![^\S\n]\|\|(?=\s|[.,:;!?)\]}\u00bb\u201d\u2019\u2026]+(?:[\s|]|$)))` :
    marker === '**' ? String.raw`(?!\/\*)` : '';
  return markdownInputRule(type, marker, new RegExp(
    String.raw`${MARKDOWN_OPENING}${m}${notOperator}(?!${escapeRegExp(marker[0])}|\s+${m})${markdownText(m)}${m}$`
  ), (match, typed) => {
    const before = typed.slice(0, match.index);
    return ADDRESS_SO_FAR.test(before) ||
      LINK_ADDRESS_SO_FAR.test(typed) ||
      endsInCode(type.spec.code ? before : typed) ||
      isMarkdownOperator(marker, before, match[1], '') ? undefined : {};
  });
}

export const ChatBold = Bold.extend({
  addKeyboardShortcuts() {
    return {'Mod-b': () => this.editor.commands.toggleBold()};
  },

  addInputRules() {
    return [markerInputRule('**', this.type)];
  },

  addPasteRules() {
    return [markPasteRule({find: doubleStarPasteRegex, type: this.type})];
  }
});

export const ChatItalic = Italic.extend({
  addKeyboardShortcuts() {
    return {'Mod-i': () => this.editor.commands.toggleItalic()};
  },

  addInputRules() {
    return [markerInputRule('__', this.type)];
  },

  addPasteRules() {
    return [markPasteRule({find: doubleUnderscorePasteRegex, type: this.type})];
  }
});

export const ChatUnderline = Underline.extend({
  addKeyboardShortcuts() {
    return {'Mod-u': () => this.editor.commands.toggleUnderline()};
  }
});

export const ChatStrike = Strike.extend({
  addKeyboardShortcuts() {
    return {};
  },

  addInputRules() {
    return [markerInputRule('~~', this.type)];
  }
});

const DATE_FLAGS = [
  'relative',
  'short_time',
  'long_time',
  'short_date',
  'long_date',
  'day_of_week'
];

export const ChatInlineCode = Mark.create({
  name: 'code',
  excludes: 'bold italic underline strike subscript superscript highlight spoiler link mentionName formattedDate code',
  code: true,
  exitable: true,

  parseHTML() {
    return [
      {tag: 'code'},
      {tag: '[data-markup*="monospace"]'}
    ];
  },

  renderHTML({HTMLAttributes}) {
    return ['span', mergeAttributes(HTMLAttributes, {
      'class': 'is-markup',
      'data-markup': 'markup-monospace',
      'style': 'font-family: markup-monospace'
    }), 0];
  },

  addInputRules() {
    return [markerInputRule('`', this.type)];
  }
});

export const ChatSpoiler = Mark.create({
  name: 'spoiler',
  inclusive: false,

  parseHTML() {
    return [
      {tag: '[data-markup*="spoiler"]'},
      {tag: '[data-spoiler]'},
      {tag: 'tg-spoiler'},
      {tag: '.tg-spoiler'},
      {tag: '.spoiler-text'}
    ];
  },

  renderHTML({HTMLAttributes}) {
    return ['span', mergeAttributes(HTMLAttributes, {
      'class': 'is-markup',
      'data-markup': 'markup-spoiler',
      'data-spoiler': '',
      'style': 'font-family: markup-spoiler'
    }), 0];
  },

  addInputRules() {
    return [markerInputRule('||', this.type)];
  }
});

export const ChatHighlight = Mark.create({
  name: 'highlight',
  excludes: 'code formattedDate',

  parseHTML() {
    return [{tag: 'mark'}, {tag: '[data-highlight]'}];
  },

  renderHTML({HTMLAttributes}) {
    return ['mark', mergeAttributes(HTMLAttributes, {
      'class': classNames('text-highlight', 'chat-input-highlight'),
      'data-highlight': ''
    }), 0];
  }
});

export const ChatFormattedDate = Mark.create({
  name: 'formattedDate',
  excludes: 'bold italic underline strike subscript superscript highlight spoiler link mentionName code formattedDate',
  inclusive: false,

  addAttributes() {
    return {
      date: ruleAttribute(0),
      pFlags: ruleAttribute({})
    };
  },

  parseHTML() {
    return [{
      tag: '[data-date]',
      getAttrs: (element) => {
        const flags = new Set((element.getAttribute('data-date-flags') || '').split(','));
        const pFlags = Object.fromEntries(DATE_FLAGS.filter((flag) => flags.has(flag)).map((flag) => [flag, true]));
        return {
          date: Number(element.getAttribute('data-date')) || 0,
          pFlags
        };
      }
    }, {
      tag: 'time[datetime]',
      getAttrs: (element) => {
        const milliseconds = Date.parse(element.getAttribute('datetime') || '');
        return Number.isFinite(milliseconds) ? {
          date: Math.floor(milliseconds / 1000),
          pFlags: {}
        } : false;
      }
    }];
  },

  renderHTML({mark, HTMLAttributes}) {
    const flags = DATE_FLAGS.filter((flag) => mark.attrs.pFlags?.[flag]);
    return ['span', mergeAttributes(HTMLAttributes, {
      'class': 'formatted-date is-markup',
      'data-date': `${mark.attrs.date}`,
      'data-date-flags': flags.join(','),
      'data-markup': 'markup-date',
      'style': 'font-family: markup-date'
    }), 0];
  }
});

export const ChatMentionName = Mark.create({
  name: 'mentionName',
  inclusive: false,

  addAttributes() {
    return {
      userId: ruleAttribute(0)
    };
  },

  parseHTML() {
    return [{
      tag: 'a.follow[data-follow]',
      // ahead of the link's `a[href]`: a mention's href is the user id, and as a link it would be one to "#42"
      priority: 51,
      getAttrs: (element) => {
        const follow = element.getAttribute('data-follow');
        return follow && /^\d+$/.test(follow) && +follow ? {userId: follow} : false;
      }
    }];
  },

  renderHTML({mark, HTMLAttributes}) {
    return ['a', mergeAttributes(HTMLAttributes, {
      'class': 'follow',
      'data-follow': `${mark.attrs.userId}`,
      'href': `#${mark.attrs.userId}`
    }), 0];
  }
});

export const ChatSubscript = Mark.create({
  name: 'subscript',
  excludes: 'superscript code formattedDate',

  parseHTML() {
    return [{tag: 'sub'}, {style: 'vertical-align=sub'}];
  },

  renderHTML({HTMLAttributes}) {
    return ['sub', mergeAttributes(HTMLAttributes, {class: 'chat-input-subscript'}), 0];
  }
});

export const ChatSuperscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript code formattedDate',

  parseHTML() {
    return [{tag: 'sup'}, {style: 'vertical-align=super'}];
  },

  renderHTML({HTMLAttributes}) {
    return ['sup', mergeAttributes(HTMLAttributes, {class: 'chat-input-superscript'}), 0];
  }
});

/**
 * Only the schema of `@tiptap/extension-link` is used. The href whitelist must stay: it stops a pasted
 * `<a href="javascript:…">` from becoming a link. It keeps upstream's contract of letting relative
 * hrefs through (see `chatInputEditorUpstreamContracts`).
 */
const LINK_HTML_ATTRIBUTES = {
  rel: 'noopener noreferrer nofollow',
  target: '_blank'
};

const STARTS_WITH_HOST = new RegExp(String.raw`^(?![^/?#]*@)` + URL_REG_EXP.slice(URL_PROTOCOL_REG_EXP_PART.length), 'i');

export const ChatLink = Mark.create({
  name: 'link',
  priority: 1000,
  keepOnSplit: false,
  exitable: true,
  inclusive: false,

  addAttributes() {
    return {
      // * the address only: Tiptap reads every declared attribute off a pasted `<a>` and puts it back on the one it
      // * draws, where a page's `class` is styled by the app's sheets (`hide` keeps the text out of sight, and it is
      // * still sent); `rel` and `target` are the constants `renderHTML` sets
      href: {default: null}
    };
  },

  parseHTML() {
    return [{
      tag: 'a[href]',
      getAttrs: (element) => (
        typeof(element) !== 'string' && isAllowedLinkHref(element.getAttribute('href')) ? null : false
      )
    }];
  },

  renderHTML({HTMLAttributes}) {
    return ['a', mergeAttributes(
      LINK_HTML_ATTRIBUTES,
      isAllowedLinkHref(HTMLAttributes.href) ? HTMLAttributes : {...HTMLAttributes, href: ''}
    ), 0];
  },

  // the address may go without its scheme, but not without its host: `/help` would lead to another site. One a rich
  // message cannot carry stays text, and so does one with a space or a `>` in it, which linkUrl reads only up to it
  addInputRules() {
    return [markdownInputRule(this.type, ')', new RegExp(MARKDOWN_LINK + '$'), ({2: address, index}, typed) => {
      const before = typed.slice(0, index);
      if(/\s|>./.test(address) || ADDRESS_SO_FAR.test(before) || LINK_ADDRESS_SO_FAR.test(before) || endsInCode(before)) return;
      const href = linkUrl(STARTS_WITH_HOST.test(address) ? 'https://' + address : address);
      return href ? {href} : undefined;
    })];
  }
});
