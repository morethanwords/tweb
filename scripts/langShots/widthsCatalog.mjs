import {cannotWrap} from './analyze.mjs';

/*
 * The text components a width budget is given for, told by the class names of the element a text stands in (or, when
 * the scan did not say, of the box that cuts it). A rule is tried on the last element of the path, then on its last three, the
 * text's own path first, and the first rule that matches wins, so the narrow ones stand above the wide ones.
 *
 * `bounded: false` is text that is free to run on: descriptions, captions, hints, messages. It gets no budget, even
 * where a screen happened to show it on one line.
 *
 * A line that cannot wrap is a bounded slot whatever it is called: one that no rule names is catalogued under its own
 * class name (`componentOf`), which is how a new component gets its budgets before anyone adds it here.
 */
// * a class by its whole name: `.row-title` is not `.row-title-right`
const cls = (names) => new RegExp(`\\.(${names})(?![\\w-])`);

const RULES = [
  // * free text first: several of these sit inside a row or a button-like box
  {id: 'popup-description', kind: 'body', match: cls('popup-description')},
  {id: 'section-caption', kind: 'body', match: cls('sidebar-left-section-caption')},
  {id: 'stars-tos', kind: 'body', match: /\.popup-stars-pay-tos/},
  {id: 'checkbox-caption', kind: 'body', match: cls('checkbox-caption')},
  {id: 'message', kind: 'body', match: cls('message|bubble-content|translatable-message|reply-subtitle')},
  {id: 'service-message', kind: 'body', match: cls('service-msg')},
  {id: 'empty-placeholder', kind: 'body', match: /\.(empty-bubble-placeholder|chatlist-empty|profile-empty)/},

  {id: 'popup-title', kind: 'title', match: cls('popup-title')},
  {id: 'sidebar-title', kind: 'title', match: cls('sidebar-header__title')},
  {id: 'chat-title', kind: 'title', match: /\.(chat-info|top)(?![\w-]).*\.(peer-title|user-title)(?![\w-])/},
  {id: 'call-title', kind: 'title', match: cls('(group-call-header|call-header)-(title|subtitle)')},
  {id: 'section-name', kind: 'title', match: cls('sidebar-left-section-name|sidebar-left-h2')},

  {id: 'tab', kind: 'tab', match: cls('menu-horizontal-div-item|tab|menu-horizontal-scrollable')},
  {id: 'menu-item-subtitle', kind: 'menu', match: cls('btn-menu-item-subtitle|btn-menu-item-text-fade')},
  {id: 'menu-item', kind: 'menu', match: cls('btn-menu-item|btn-menu-item-text')},
  {id: 'popup-button', kind: 'button', match: cls('popup-button')},
  {id: 'popup-footer-button', kind: 'button', match: cls('popup-footer-button')},
  {id: 'tile-button', kind: 'button', match: cls('btn-tile|btn-tile-text')},
  {id: 'call-button', kind: 'button', match: cls('call-button-text')},
  {id: 'reply-keyboard-button', kind: 'button', match: cls('reply-markup-button|reply-keyboard-button')},
  {id: 'chat-input-button', kind: 'button', match: cls('chat-input-control-button')},
  {id: 'pinned-button', kind: 'button', match: cls('pinned-container-button')},
  {id: 'corner-button', kind: 'button', match: cls('btn-corner')},
  {id: 'primary-button', kind: 'button', match: cls('btn-primary')},
  {id: 'button', kind: 'button', match: /^button(?![\w-])|\.(btn|btn-icon|btn-transparent|btn-control)(?![\w-])/},

  {id: 'chip', kind: 'badge', match: /\.(selector-user|chip|rowChip\w*)(?![\w-])/},
  {id: 'badge', kind: 'badge', match: /\.([\w-]*badge[\w-]*|member-tag[\w-]*|ribbon\w*)(?![\w-])/},
  {id: 'toast', kind: 'toast', match: /\.(toast|snackbar)/},
  {id: 'tooltip', kind: 'toast', match: /\.tooltip/},

  {id: 'row-value', kind: 'value', match: /\.row-(mid)?title-right(?![\w-])/},
  {id: 'row-midtitle', kind: 'row', match: cls('row-midtitle')},
  {id: 'row-title', kind: 'row', match: cls('row-title')},
  // * a subtitle that wraps is a description of the row
  {id: 'row-subtitle', kind: 'row', match: /\.row-subtitle/, wrapping: 'body'},
  {id: 'dialog-subtitle', kind: 'row', match: cls('dialog-subtitle|user-last-message')},
  {id: 'peer-title', kind: 'row', match: cls('peer-title')},
  {id: 'table-key', kind: 'cell', match: /^t[dh](?![\w-])[\w.-]*\.key(?![\w-])/},
  // * a cell that wraps holds a value of any length
  {id: 'table-cell', kind: 'cell', match: /^(td|th|table)(?![\w-])/, wrapping: 'body'},
  {id: 'field-label', kind: 'field', match: /\.input-field(?![\w-])[^>]*> label(?![\w-])|\.(input-field-placeholder|input-field-label|input-search-placeholder)(?![\w-])/},
  {id: 'document', kind: 'row', match: cls('(document|audio)-(name|size|title|subtitle|time)')}
];

// * boxes that hold other things: their name says nothing of the text found in them
const CONTAINER = new RegExp('^(' + [
  '.*(scrollable|container|content|body|wrapper|section|screen|pages?|tabs?|items?|list|inner|outer|root|surface)',
  '(scrollable|container|content|tabs?|transition|sidebar|popup|row|screen)(-.*|[A-Z].*)?',
  'call|group-call|primary|secondary|no-wrap|i18n|z-depth-1|active|danger|movable-element|old|card'
].join('|') + ')$', 'i');
const HEADING_FONT_SIZE = 20;

const segmentsOf = (path) => path ? path.split(' > ') : [];

function ownName(segments) {
  for(let i = segments.length - 1; i >= Math.max(0, segments.length - 2); --i) {
    const name = segments[i].split(/[.#]/).slice(1).find((part) => !CONTAINER.test(part));
    if(name) return name;
  }
}

/**
 * The component a text stands in: `{id, kind, bounded, named}`. `named` is false for one known by its styles alone,
 * which the catalog should come to name.
 */
export function componentOf(occurrence) {
  const {slot} = occurrence;
  const single = cannotWrap(slot);
  const paths = [segmentsOf(slot.textPath), segmentsOf(slot.path)].filter((segments) => segments.length);
  for(const segments of paths) {
    const tail = segments.slice(-3).join(' > ');
    const last = segments.at(-1);
    const rule = RULES.find(({match}) => match.test(last)) ?? RULES.find(({match}) => match.test(tail));
    if(rule) {
      const kind = !single && rule.wrapping ? rule.wrapping : rule.kind;
      return {id: rule.id, kind, bounded: kind !== 'body', named: true};
    }
  }

  if(single) {
    const name = paths.map(ownName).find(Boolean);
    return {id: name ?? 'line', kind: 'line', bounded: true, named: false};
  }

  if(slot.fontSize >= HEADING_FONT_SIZE && slot.lines <= 2) {
    return {id: 'heading', kind: 'title', bounded: true, named: false};
  }

  return {id: 'text', kind: 'body', bounded: false, named: false};
}
