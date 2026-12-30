import {Extension} from '@tiptap/core';
import {DOMParser as ProseMirrorDOMParser, DOMSerializer, Fragment, type Mark, type Node as ProseMirrorNode, type ResolvedPos, type Schema, Slice} from '@tiptap/pm/model';
import {Plugin} from '@tiptap/pm/state';
import {CellSelection, isInTable} from '@tiptap/pm/tables';
import type {EditorView} from '@tiptap/pm/view';
import {effectiveOrderedListItemValue, listItemMarkers} from '@components/chat/inputEditor/orderedList';
import {entitiesFittingSchema, telegramTextToTiptap} from '@components/chat/inputEditor/model';
import {richMessageToTiptap} from '@components/chat/inputEditor/richMessage';
import {parsePastedMarkdown, pastedEdges} from '@components/chat/inputEditor/markdownPaste';
import {keepsMarkdownText} from '@components/chat/inputEditor/extensions/marks';
import normalizeLineBreaks from '@helpers/string/normalizeLineBreaks';
import {buildChatTableClipboardSerializer} from '@components/chat/inputEditor/tableClipboard';
import {getCopiedTextWithEntities} from '@helpers/prepareTextWithEntitiesForCopying';
import {getCopiedRichBlocks} from '@lib/richQuote';
import {richMessageOfBlocks} from '@lib/richMessage';
import type {PageBlock, PageListItem, PageListOrderedItem, RichMessage} from '@layer';
import type {ChatInputEditorOptions} from '@components/chat/inputEditor/types';
import instantViewStyles from '@components/instantViewStyles';

function directListItems(list: HTMLOListElement | HTMLUListElement) {
  return Array.from(list.children).filter(
    (child): child is HTMLLIElement => child.tagName === 'LI'
  );
}

function directCheckbox(item: HTMLLIElement) {
  return Array.from(item.children).find((child): child is HTMLInputElement => (
    child.tagName === 'INPUT' && (child as HTMLInputElement).type === 'checkbox'
  ));
}

function normalizeChecklist(list: HTMLOListElement | HTMLUListElement) {
  const items = directListItems(list);
  const checkboxes = items.map(directCheckbox);
  if(!checkboxes.some(Boolean)) return;

  const taskList = list.tagName === 'UL' && checkboxes.every(Boolean);
  if(taskList) list.dataset.type = 'taskList';
  items.forEach((item, index) => {
    const checkbox = checkboxes[index];
    if(!checkbox) return;

    const checked = checkbox.checked || checkbox.hasAttribute('checked');
    if(taskList) {
      item.dataset.type = 'taskItem';
    } else {
      item.dataset.checkbox = 'true';
    }
    item.dataset.checked = checked ? 'true' : 'false';
    checkbox.remove();
  });
}

function normalizeDetails(details: HTMLDetailsElement) {
  if(details.hasAttribute('data-rich-message-details')) return;

  const ownerDocument = details.ownerDocument;
  const nativeSummary = Array.from(details.children).find(
    (child): child is HTMLElement => child.tagName === 'SUMMARY'
  );
  const summary = nativeSummary || ownerDocument.createElement('div');
  const body = ownerDocument.createElement('div');
  const bodyNodes = Array.from(details.childNodes).filter((child) => child !== nativeSummary);

  details.setAttribute('data-rich-message-details', '');
  details.setAttribute('data-editor-open', details.open ? 'true' : 'false');
  summary.setAttribute('data-details-summary', '');
  body.setAttribute('data-details-body', '');
  body.append(...bodyNodes);
  if(!body.textContent?.trim() && !body.children.length) {
    body.append(ownerDocument.createElement('p'));
  }
  details.replaceChildren(summary, body);
}

function normalizeBlockquoteCaption(blockquote: HTMLQuoteElement) {
  const caption = Array.from(blockquote.children).find((child) => child.tagName === 'CITE');
  caption?.setAttribute('data-blockquote-caption-content', '');
}

function normalizePullquote(aside: HTMLElement) {
  if(aside.hasAttribute('data-pullquote')) return;

  const ownerDocument = aside.ownerDocument;
  const caption = Array.from(aside.children).find((child) => child.tagName === 'CITE');
  const text = ownerDocument.createElement('div');
  const textNodes = Array.from(aside.childNodes).filter((child) => child !== caption);
  text.setAttribute('data-pullquote-text', '');
  text.append(...textNodes);
  aside.setAttribute('data-pullquote', '');
  if(caption) caption.setAttribute('data-pullquote-caption', '');
  aside.replaceChildren(text, ...(caption ? [caption] : []));
}

function normalizeRenderedMathBlock(container: Element) {
  const source = Array.from(container.children).find(
    (child) => child.tagName === 'TG-MATH-BLOCK'
  );
  if(source) container.replaceWith(source);
}

export function normalizeChatInputRichClipboardHTML(
  html: string,
  ownerDocument: Document = document
) {
  const template = ownerDocument.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('details').forEach(normalizeDetails);
  template.content.querySelectorAll<HTMLQuoteElement>('blockquote').forEach(normalizeBlockquoteCaption);
  template.content.querySelectorAll<HTMLElement>('aside').forEach(normalizePullquote);
  template.content.querySelectorAll('.math').forEach(normalizeRenderedMathBlock);
  template.content.querySelectorAll<HTMLOListElement | HTMLUListElement>('ol, ul')
  .forEach(normalizeChecklist);
  return template.innerHTML;
}

const LIST_NODE_NAMES = new Set(['bulletList', 'orderedList', 'taskList']);

// ProseMirror collapses tabs and leading spaces outside preformatted text.
function preformattedText(ownerDocument: Document, text: string) {
  const span = ownerDocument.createElement('span');
  span.style.whiteSpace = 'pre';
  span.textContent = text;
  return span;
}

function listAsLines(list: ProseMirrorNode, depth: number, serializer: DOMSerializer, ownerDocument: Document) {
  const lines: HTMLParagraphElement[] = [];
  const markers = listItemMarkers(list);
  list.forEach((item, _offset, index) => {
    let prefix = '  '.repeat(depth) + markers[index];
    const addLines = (node: ProseMirrorNode) => {
      if(LIST_NODE_NAMES.has(node.type.name)) {
        lines.push(...listAsLines(node, depth + 1, serializer, ownerDocument));
      } else if(node.isTextblock) {
        const line = ownerDocument.createElement('p');
        if(prefix) {
          line.append(preformattedText(ownerDocument, prefix));
          prefix = '';
        }
        line.append(serializer.serializeFragment(node.content, {document: ownerDocument}));
        lines.push(line);
      } else {
        node.forEach(addLines);
      }
    };
    item.forEach(addLines);
  });
  return lines;
}

function pastedListsAsText(html: string, richSchema: Schema, ownerDocument: Document) {
  const template = ownerDocument.createElement('template');
  template.innerHTML = html;
  const lists = template.content.querySelectorAll<HTMLOListElement | HTMLUListElement>('ol, ul');
  if(!lists.length) return html;

  lists.forEach(normalizeChecklist);
  const parser = ProseMirrorDOMParser.fromSchema(richSchema);
  const serializer = DOMSerializer.fromSchema(richSchema);
  lists.forEach((list) => {
    // an inner list goes with its outer one
    if(list.parentElement?.closest('ol, ul')) return;
    const wrapper = ownerDocument.createElement('div');
    list.replaceWith(wrapper);
    wrapper.append(list);
    const lines: HTMLParagraphElement[] = [];
    parser.parse(wrapper).forEach((node) => {
      if(LIST_NODE_NAMES.has(node.type.name)) lines.push(...listAsLines(node, 0, serializer, ownerDocument));
    });
    wrapper.replaceWith(...lines);
  });
  return template.innerHTML;
}

export const ChatPlainListPaste = Extension.create<{richSchema?: () => Schema}>({
  name: 'chatPlainListPaste',

  addOptions() {
    return {richSchema: undefined};
  },

  addProseMirrorPlugins() {
    const {richSchema} = this.options;
    return [new Plugin({
      props: {
        transformPastedHTML: (html, view) => view.state.schema.nodes.listItem || !richSchema ?
          html :
          pastedListsAsText(html, richSchema(), view.dom.ownerDocument)
      }
    })];
  }
});

// whitespace HTML collapses, and only that: a no-break space is text
const COLLAPSIBLE_SPACE = /^[\t\n\f\r ]*$/;

// what a copy may hold beside its content: whitespace, comments, metadata, the browser's line break
// for a selection that ended past a line
function isClipboardFiller(node: Node) {
  return node.nodeType === node.COMMENT_NODE ||
    (node.nodeType === node.TEXT_NODE && COLLAPSIBLE_SPACE.test(node.textContent ?? '')) ||
    (node.nodeType === node.ELEMENT_NODE && (node as Element).matches('meta, style, link, br.Apple-interchange-newline'));
}

function previousContent(node: Node) {
  let previous = node.previousSibling;
  while(previous && isClipboardFiller(previous)) previous = previous.previousSibling;
  return previous;
}

function lastContent(parent: Node) {
  const last = parent.lastChild;
  return last && isClipboardFiller(last) ? previousContent(last) : last;
}

// the blocks a browser copies the element of when a selection ends at their start, and the elements
// that copy can hold
const EDGE_BLOCKS = 'ol, ul, li, blockquote, table, details';
const EDGE_BLOCK_PARTS = new Set([
  'OL', 'UL', 'LI', 'BLOCKQUOTE', 'DETAILS', 'SUMMARY', 'P', 'DIV',
  'TABLE', 'CAPTION', 'COLGROUP', 'COL', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD'
]);

// attributes that lay out or style an element and no more; any other (a checklist item's
// `data-checkbox`) may be what the field reads out of it
const LAYOUT_ATTRIBUTES = new Set([
  'class', 'style', 'dir', 'lang', 'id', 'role', 'start', 'reversed', 'type', 'value',
  'colspan', 'rowspan', 'align', 'valign', 'width', 'height'
]);

function isEmptyEdgeBlock(element: Element) {
  return element.matches(EDGE_BLOCKS) &&
    COLLAPSIBLE_SPACE.test(element.textContent) &&
    [element, ...Array.from(element.querySelectorAll('*'))].every((part) => (
      EDGE_BLOCK_PARTS.has(part.tagName) &&
      Array.from(part.attributes).every(({name}) => LAYOUT_ATTRIBUTES.has(name) || name.startsWith('aria-'))
    ));
}

/** A copy ending where a list, quote or table begins brings that block's empty element along, which would paste as an empty bullet. Never inside a table: there it is a cell of the grid. */
function removeTrailingEmptyBlock(root: DocumentFragment) {
  for(let last = lastContent(root); last && last.nodeType === last.ELEMENT_NODE; last = lastContent(last)) {
    const element = last as Element;
    if(isEmptyEdgeBlock(element)) {
      let before: Node | null = null;
      for(let node: Node | null = element; node && node !== root && !before; node = node.parentNode) {
        before = previousContent(node);
      }

      if(!before) return false;
      // a reversed list counts down from its number of items: one fewer, the rest keep their numbers
      const list = element.parentElement;
      if(element.tagName === 'LI' && list?.tagName === 'OL' && list.hasAttribute('reversed') && !list.hasAttribute('start')) {
        list.setAttribute('start', '' + directListItems(list as HTMLOListElement).length);
      }

      element.remove();
      return true;
    }

    if(element.tagName === 'TABLE') return false;
  }

  return false;
}

type AtomText = (element: Element) => string | undefined;

function atomReader(schema: Schema): AtomText {
  const parser = ProseMirrorDOMParser.fromSchema(schema);
  return (element) => {
    if(element.tagName === 'BR' || element.hasChildNodes()) return;
    // * read where it was parsed, the paste's inert document: put into the app's, even a detached node of it, a
    // * pasted `<img>` would load there and run its `onerror`
    const container = element.ownerDocument.createElement('div');
    container.append(element.cloneNode(true));
    const {content} = parser.parseSlice(container);
    if(!content.size) return;
    return content.textBetween(0, content.size, '', (leaf) => leaf.type.spec.leafText?.(leaf) ?? '');
  };
}

function isBlankParagraph(paragraph: Element, atomText: AtomText) {
  return !paragraph.textContent.trim() &&
    !Array.from(paragraph.querySelectorAll('*')).some((element) => atomText(element) !== undefined);
}

function nextParagraph(paragraph: Element) {
  let next = paragraph.nextSibling;
  while(next && next.nodeType !== next.ELEMENT_NODE && !next.textContent?.trim()) {
    next = next.nextSibling;
  }

  return (next as Element)?.tagName === 'P' ? next as HTMLParagraphElement : undefined;
}

// the parents ProseMirror keeps a pasted block's last <br> in (prosemirror-view's `inlineParents`);
// anywhere else it drops that one
const BREAK_KEEPING_PARENTS = /^(a|abbr|acronym|b|cite|code|del|em|i|ins|kbd|label|output|q|ruby|s|samp|span|strong|sub|sup|time|u|tt|var)$/i;

function isDroppedBreak(br: Node) {
  return !br.nextSibling && br.parentNode && !BREAK_KEEPING_PARENTS.test(br.parentNode.nodeName);
}

function breaksAtEdge(paragraph: Element, atEnd: boolean, atomText: AtomText) {
  const nodes: Node[] = [];
  const walker = paragraph.ownerDocument.createTreeWalker(paragraph, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while(walker.nextNode()) nodes.push(walker.currentNode);
  if(atEnd) nodes.reverse();

  for(const node of nodes) {
    if(node.nodeName === 'BR') {
      if(!isDroppedBreak(node)) return true;
    } else if(node.nodeType === node.TEXT_NODE ? node.textContent?.trim() : atomText(node as Element) !== undefined) {
      return false;
    }
  }

  return false;
}

type PlainWord = {word: string, paragraph: number, lineStart: boolean};

function plainTextWords(text: string) {
  const words: PlainWord[] = [];
  let paragraph = 0, blank = false;
  for(const line of text.split(/\r\n?|\n/)) {
    const lineWords = line.split(/\s+/).filter(Boolean);
    if(!lineWords.length) {
      blank = true;
      continue;
    }

    if(blank && words.length) ++paragraph;
    blank = false;
    lineWords.forEach((word, index) => words.push({word, paragraph, lineStart: !index}));
  }

  return words;
}

const BLOCK_ELEMENTS = 'address, article, aside, blockquote, dd, details, div, dl, dt, figcaption, figure, footer, ' +
  'h1, h2, h3, h4, h5, h6, header, li, main, nav, ol, p, pre, section, summary, table, td, th, tr, ul';

function fragmentWords(root: DocumentFragment, atomText: AtomText) {
  const words: {word: string, paragraph: Element | null | undefined, itemStart: boolean}[] = [];
  let text = '', block: Element | null | undefined, paragraph: Element | null | undefined, item: Element | null | undefined, lastItem: Element | null | undefined;
  const flush = () => {
    text.split(/\s+/).filter(Boolean).forEach((word) => {
      words.push({word, paragraph, itemStart: !!item && item !== lastItem});
      lastItem = item;
    });
    text = '';
  };

  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  while(walker.nextNode()) {
    const node = walker.currentNode;
    const parent = node.parentElement;
    const piece = node.nodeType === node.TEXT_NODE ? node.textContent :
      node.nodeName === 'BR' ? ' ' :
      atomText(node as Element);
    if(!piece || parent?.closest('head, noscript, object, script, style, title')) continue;
    const nodeBlock = parent?.closest(BLOCK_ELEMENTS);
    if(nodeBlock !== block) {
      flush();
      block = nodeBlock;
      paragraph = parent?.closest('p');
      item = parent?.closest('li');
    }

    text += piece;
  }

  flush();
  return words;
}

// what a plain text writes before a list's item: a bullet, a number or a letter with its dot
const LIST_MARKER = /^(?:[-*+•◦▪‣·–]|\(?[\da-z]{1,6}[.)])$/i;

function paragraphsInText(root: DocumentFragment, plain: PlainWord[], atomText: AtomText) {
  // where each word is among the plain text's, and how far that list is used up
  const positions = new Map<string, {indexes: number[], next: number}>();
  plain.forEach(({word}, index) => {
    const entry = positions.get(word);
    if(entry) entry.indexes.push(index);
    else positions.set(word, {indexes: [index], next: 0});
  });

  const found = new Map<Element, {first: number, last: number}>();
  const missing = new Set<Element>();
  let cursor = 0;
  for(const {word, paragraph, itemStart} of fragmentWords(root, atomText)) {
    // an item's marker before the line it starts is no word of the item, though it may read the same
    const marker = plain[cursor];
    if(itemStart && marker?.lineStart && LIST_MARKER.test(marker.word) && plain[cursor + 1]?.word === word) ++cursor;
    const entry = positions.get(word);
    while(entry && entry.next < entry.indexes.length && entry.indexes[entry.next] < cursor) ++entry.next;
    const index = entry?.indexes[entry.next];
    if(index === undefined) {
      if(paragraph) missing.add(paragraph);
      continue;
    }

    cursor = index + 1;
    if(!paragraph) continue;
    const span = found.get(paragraph);
    if(span) span.last = index;
    else found.set(paragraph, {first: index, last: index});
  }

  missing.forEach((paragraph) => found.delete(paragraph));
  return found;
}

// Editor paragraphs touch, so use the clipboard's plain text to tell when to insert a blank line.
function keepPastedParagraphsApart(root: DocumentFragment, text: string | undefined, view: EditorView) {
  const ownerDocument = view.dom.ownerDocument;
  const atomText = atomReader(view.state.schema);
  const paragraphs = Array.from(root.querySelectorAll('p')).filter((paragraph) => !isBlankParagraph(paragraph, atomText));
  if(paragraphs.length < 2) return false;
  const plain = text ? plainTextWords(text) : [];
  if(plain.length && !plain[plain.length - 1].paragraph) return false;

  const found = plain.length ? paragraphsInText(root, plain, atomText) : undefined;
  const apartInText = (paragraph: Element, next: Element) => {
    const [before, after] = [found?.get(paragraph), found?.get(next)];
    return !before || !after || plain[after.first].paragraph > plain[before.last].paragraph;
  };

  let changed = false;
  paragraphs.forEach((paragraph) => {
    const next = nextParagraph(paragraph);
    if(
      !next ||
      paragraph.classList.contains(instantViewStyles.Paragraph) ||
      isBlankParagraph(next, atomText) ||
      breaksAtEdge(paragraph, true, atomText) ||
      breaksAtEdge(next, false, atomText) ||
      (found && !apartInText(paragraph, next))
    ) return;

    paragraph.after(ownerDocument.createElement('p'));
    changed = true;
  });
  return changed;
}

function wrapTableParts(root: DocumentFragment) {
  const first = Array.from(root.children).find((element) => !isClipboardFiller(element));
  if(!first?.matches('tr, td, th, thead, tbody, tfoot, caption, colgroup, col')) return;
  const ownerDocument = root.ownerDocument;
  const table = ownerDocument.createElement('table');
  let container: HTMLElement = table;
  const cell = first.matches('td, th');
  if(cell || first.tagName === 'TR') container = container.appendChild(ownerDocument.createElement('tbody'));
  if(cell) container = container.appendChild(ownerDocument.createElement('tr'));
  else if(first.tagName === 'COL') container = container.appendChild(ownerDocument.createElement('colgroup'));
  container.append(root);
  root.append(table);
  return container;
}

// Without table nodes ProseMirror flattens rows and cells, but still breaks at a footer or a block inside a cell.
function separateTableCells(root: DocumentFragment, text: string | undefined, schema: Schema) {
  if(schema.nodes.table || !schema.nodes.hardBreak || !text || !/[\t\r\n]/.test(text)) return false;

  wrapTableParts(root);
  const tables = root.querySelectorAll('table');
  tables.forEach((table) => {
    let previous: Element | null = table.caption;
    for(const row of Array.from(table.rows)) {
      if(row.parentElement === table.tFoot && !row.sectionRowIndex) previous = null;
      for(const cell of Array.from(row.cells)) {
        if(previous && !previous.lastElementChild?.matches(BLOCK_ELEMENTS) && !cell.firstElementChild?.matches(BLOCK_ELEMENTS)) {
          cell.prepend(preformattedText(root.ownerDocument, previous.parentElement === row ? '\t' : '\n'));
        }
        previous = cell;
      }
    }
  });
  return !!tables.length;
}

// what the pasted stylesheets may cost: selectors tried on elements, and declarations put on them
const PASTED_STYLE_MATCHES_LIMIT = 32 * 1024 * 1024;
const PASTED_STYLE_TEXT_LIMIT = 1024 * 1024;

/** ProseMirror's own application of `<style>`s appends each rule to `style.cssText`, which reparses all appended before it: a page's few KB of rules took a minute. */
function inlineStylesheets(root: DocumentFragment) {
  const styles = Array.from(root.querySelectorAll('style'));
  if(!styles.length) return false;

  // a selector reads bare table parts in their table, as ProseMirror's reading matched them (a fragment's table parts
  // are in it already)
  const tableParts = wrapTableParts(root);
  const styleDocument = root.ownerDocument.implementation.createHTMLDocument('');
  styleDocument.body.append(root);
  const declarations = new Map<HTMLElement, string[]>();
  const elementsCount = styleDocument.body.querySelectorAll('*').length;
  let matches = 0, length = 0;
  for(const sheet of Array.from(styleDocument.styleSheets)) {
    for(const rule of Array.from(sheet.cssRules)) {
      if(rule.type !== CSSRule.STYLE_RULE) continue;
      const {selectorText, style: {cssText}} = rule as CSSStyleRule;
      if(!cssText) continue;
      const elements = styleDocument.body.querySelectorAll<HTMLElement>(selectorText);
      length += elements.length * cssText.length;
      if((matches += elementsCount) > PASTED_STYLE_MATCHES_LIMIT || length > PASTED_STYLE_TEXT_LIMIT) {
        declarations.clear();
        break;
      }

      elements.forEach((element) => {
        const texts = declarations.get(element);
        if(texts) texts.push(cssText);
        else declarations.set(element, [element.getAttribute('style') || '', cssText]);
      });
    }
  }

  declarations.forEach((texts, element) => element.setAttribute('style', texts.join(';')));
  while(styleDocument.body.firstChild) root.append(styleDocument.body.firstChild);
  if(tableParts) root.replaceChildren(...Array.from(tableParts.childNodes));
  styles.forEach((style) => style.remove());
  return true;
}

function keepClipboardFragment(root: DocumentFragment, inTable: boolean, schema: Schema) {
  const ownerDocument = root.ownerDocument;
  const walker = ownerDocument.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  let start: Node | undefined;
  while(walker.nextNode()) {
    const comment = walker.currentNode;
    if(!start && comment.nodeValue?.trim() === 'StartFragment') {
      start = comment;
    } else if(start && comment.nodeValue?.trim() === 'EndFragment') {
      // Match ProseMirror's table-part context before CSS or another paste transform reads it.
      const tableParts = wrapTableParts(root);
      // while selectors still have their source context
      inlineStylesheets(root);

      // A grid pasted into a table stays rows or cells, so the table plugin can replace that grid.
      if(inTable && tableParts) {
        const rules = ProseMirrorDOMParser.fromSchema(schema).rules;
        const properties = new Set<string>();
        for(const rule of rules) {
          if('style' in rule && rule.mark) properties.add(rule.style.split('=')[0]);
        }

        const inherited = new Map<string, string>();
        for(let parent: HTMLElement | null = tableParts; parent; parent = parent.parentElement) {
          for(const property of properties) {
            const value = parent.style.getPropertyValue(property);
            if(value && !inherited.has(property)) inherited.set(property, value);
          }
        }

        for(const [property, value] of inherited) {
          if(!rules.some((rule) => {
            if(!('style' in rule) || !rule.mark) return false;
            const equals = rule.style.indexOf('=');
            return (equals === -1 ? rule.style : rule.style.slice(0, equals)) === property &&
              (equals === -1 || rule.style.slice(equals + 1) === value) &&
              (!rule.getAttrs || rule.getAttrs(value) !== false);
          })) continue;
          for(const child of Array.from(tableParts.children) as HTMLElement[]) {
            if(!child.style.getPropertyValue(property)) child.style.setProperty(property, value);
          }
        }

        root.replaceChildren(...Array.from(tableParts.childNodes));
      }

      const range = ownerDocument.createRange();
      range.setStartAfter(start);
      range.setEndBefore(comment);
      // Source and cloned lists stay in document order, including lists the range only partly takes.
      const listStarts = Array.from(root.querySelectorAll('ol'))
      .filter((list) => range.intersectsNode(list))
      .map((list) => {
        const items = directListItems(list);
        const first = items.findIndex((item) => range.intersectsNode(item));
        if(first === -1) return;
        return {
          start: first > 0 ? effectiveOrderedListItemValue({
            attrs: {start: list.hasAttribute('start') ? list.start : undefined, reversed: list.reversed},
            childCount: items.length,
            child: (index) => ({attrs: {value: items[index].hasAttribute('value') ? items[index].value : undefined}})
          }, first) : undefined,
          implicitReversedCount: list.reversed && (!list.hasAttribute('start') ||
            list.getAttribute('data-list-start-explicit') === 'false') ? items.length : undefined
        };
      });
      let content: Node = range.cloneContents();
      for(let context: Node | null = range.commonAncestorContainer; context && context !== root; context = context.parentNode) {
        const wrapper = context.cloneNode(false);
        wrapper.appendChild(content);
        content = wrapper;
      }

      root.replaceChildren(content);
      root.querySelectorAll('ol').forEach((list, index) => {
        const source = listStarts[index];
        let start = source?.start;
        if(start === undefined && source?.implicitReversedCount !== undefined &&
          directListItems(list).length !== source.implicitReversedCount) start = source.implicitReversedCount;
        if(start !== undefined) {
          list.setAttribute('start', '' + start);
          if(list.hasAttribute('data-list-start-explicit')) list.setAttribute('data-list-start-explicit', 'true');
        }
      });
      return true;
    }
  }

  return false;
}

function clipboardHasSourceContext(root: DocumentFragment, text: string) {
  const selected = plainTextWords(text).map(({word}) => word).join(' ');
  const content = fragmentWords(root, () => undefined).map(({word}) => word).join(' ');
  return !!selected && content !== selected && content.includes(selected);
}

/** A form's controls named `tagName`, `nodeName`, `parentNode` … shadow its properties, so a form is replaced through a range and `Element`'s own methods. */
function unwrapForms(root: DocumentFragment) {
  const forms = root.querySelectorAll('form');
  const range = root.ownerDocument.createRange();
  const {getAttributeNames, getAttribute} = Element.prototype;
  forms.forEach((form) => {
    const block = root.ownerDocument.createElement('div');
    getAttributeNames.call(form).forEach((name: string) => block.setAttribute(name, getAttribute.call(form, name) ?? ''));
    range.selectNodeContents(form);
    block.append(range.extractContents());
    range.selectNode(form);
    range.deleteContents();
    range.insertNode(block);
  });
  return !!forms.length;
}

/** Listed after `ChatPlainListPaste` so it reads the HTML first (Tiptap asks the plugins in reverse), before a list is written out as paragraphs. */
export const ChatPastedBlocks = Extension.create({
  name: 'chatPastedBlocks',

  addProseMirrorPlugins() {
    // the plain text of the paste or drop under way: ProseMirror reads the HTML within its event,
    // and hands only the HTML on
    let text: string | undefined;
    let isPaste = false;
    // that event, and the one ProseMirror has begun to read the clipboard of
    let current: Event | undefined;
    let read: Event | undefined;
    const readText = (_view: EditorView, event: ClipboardEvent | DragEvent) => {
      isPaste = event.type === 'paste';
      text = ((event as ClipboardEvent).clipboardData || (event as DragEvent).dataTransfer)?.getData('text/plain');
      current = event;
      queueMicrotask(() => text = current = undefined);
      return false;
    };

    // ProseMirror prevents the event's default only once it has read the clipboard and put it into the
    // document. A hook or the parser throwing on the way leaves the event to the browser, which inserts
    // the clipboard's HTML into the field as it is, past the schema: frames, forms and styles included.
    // What could not be read is not pasted at all
    const keepFromBrowser = (event: Event) => {
      if(event === read && !event.defaultPrevented) event.preventDefault();
      read = undefined;
    };

    return [new Plugin({
      // a listener the field's element gets here runs after ProseMirror's own, whether that threw or not
      view: ({dom}) => {
        dom.addEventListener('paste', keepFromBrowser);
        dom.addEventListener('drop', keepFromBrowser);
        return {
          destroy: () => {
            dom.removeEventListener('paste', keepFromBrowser);
            dom.removeEventListener('drop', keepFromBrowser);
          }
        };
      },
      props: {
        handleDOMEvents: {paste: readText, drop: readText},
        transformPastedText: (pasted) => {
          read = current;
          return pasted;
        },
        transformPastedHTML: (html, view) => {
          read = current;
          // Native HTML clipboards can include the source document around the copied fragment.
          // Keep only the fragment before any paste plugin interprets its blocks or metadata.
          const template = view.dom.ownerDocument.createElement('template');
          template.innerHTML = html;
          const root = template.content;
          const unwrapped = unwrapForms(root);
          const clipped = html.includes('StartFragment') && keepClipboardFragment(root, isInTable(view.state), view.state.schema);
          if(isPaste && !clipped && text && /<html[\s>]/i.test(html) && clipboardHasSourceContext(root, text)) {
            // Replace contradictory HTML within the normal paste pipeline, so every event hook
            // (including Markdown paste-rule bookkeeping) still observes the native event.
            let plain = text;
            view.someProp('transformPastedText', (transform) => {plain = transform(plain, true, view);});
            const {$from} = view.state.selection;
            const slice = view.someProp('clipboardTextParser', (parse) => parse(plain, $from, true, view)) ||
              parseClipboardTextLines(plain, $from, view);
            // read as text in place of the HTML, not pasted as plain text: a plain paste brings no HTML
            textPastes.set(view, {text: plain, plain: false});
            root.replaceChildren(DOMSerializer.fromSchema(view.state.schema).serializeFragment(slice.content, {
              document: view.dom.ownerDocument
            }));
            root.firstElementChild?.setAttribute('data-pm-slice', `${slice.openStart} ${slice.openEnd} []`);
            return template.innerHTML;
          }
          // a paste without the fragment's marks has its stylesheets read here too, last, as ProseMirror read them: not
          // by ProseMirror
          if(root.querySelector('[data-pm-slice]')) {
            return inlineStylesheets(root) || clipped || unwrapped ? template.innerHTML : html;
          }
          const removed = removeTrailingEmptyBlock(root);
          const spaced = keepPastedParagraphsApart(root, text, view);
          const inlined = inlineStylesheets(root);
          const separated = isPaste && separateTableCells(root, text, view.state.schema);
          return clipped || unwrapped || removed || spaced || inlined || separated ? template.innerHTML : html;
        }
      }
    })];
  }
});

function hasOwnListMarkers(blocks: PageBlock[]): boolean {
  return blocks.some((block) => {
    switch(block._) {
      case 'pageBlockList':
      case 'pageBlockOrderedList':
        return (block.items as (PageListItem | PageListOrderedItem)[])
        .some((item) => ('num' in item && item.num) || ('blocks' in item && hasOwnListMarkers(item.blocks)));
      case 'pageBlockBlockquoteBlocks':
      case 'pageBlockDetails':
        return hasOwnListMarkers(block.blocks);
      default:
        return false;
    }
  });
}

/** The field's document of a message's blocks; undefined where the field's schema cannot hold them. */
function richMessageDocument(message: RichMessage.richMessage, schema: Schema) {
  try {
    const doc = schema.nodeFromJSON(richMessageToTiptap(message));
    doc.check();
    return doc;
  } catch(err) {}
}

// only a paragraph at an edge joins the line it is pasted into: a heading or a list there would become its text; nor
// does one whose edge the clipboard ended with a line break
export function joiningSlice(content: Fragment, schema: Schema, joins = {start: true, end: true}) {
  const isOpen = (node: ProseMirrorNode | null, join: boolean) => join && node?.type === schema.nodes.paragraph ? 1 : 0;
  return new Slice(content, isOpen(content.firstChild, joins.start), isOpen(content.lastChild, joins.end));
}

function hasQuoteAuthor(doc: ProseMirrorNode) {
  let found = false;
  doc.descendants((node) => {
    found ||= node.type.name === 'blockquoteCaption' && !!node.content.size;
    return !found;
  });
  return found;
}

function copiedRichMessageDocument(blocks: PageBlock[] | undefined, schema: Schema) {
  if(!blocks) return;
  try {
    const content = getCopiedRichBlocks(blocks);
    // Fall back to the copied plain representation when a list has custom markers the editor would renumber.
    if(!content.length || hasOwnListMarkers(content)) return;
    const doc = richMessageDocument(richMessageOfBlocks(content), schema);
    // a plain field shows a quote's author but leaves it out of the message it gives
    return !schema.nodes.table && doc && hasQuoteAuthor(doc) ? undefined : doc;
  } catch(err) {}
}

/** Blocks as they go in at `$from`: into a quote its lines, a quote's caption a line of them — quotes do not nest */
export function blocksAt(doc: ProseMirrorNode, $from: ResolvedPos, schema: Schema) {
  const intoQuote = $from.parent.type !== schema.nodes.blockquoteCaption &&
    Array.from({length: $from.depth}, (_, depth) => $from.node(depth + 1))
    .some((node) => node.type === schema.nodes.blockquote);
  const nodes: ProseMirrorNode[] = [];
  doc.forEach((node) => {
    if(intoQuote && node.type === schema.nodes.blockquote) {
      node.forEach((child) => {
        if(child.type !== schema.nodes.blockquoteCaption) {
          nodes.push(child);
        } else if(child.content.size) {
          nodes.push(schema.nodes.paragraph.create(null, Fragment.from(schema.text('— ')).append(child.content)));
        }
      });
    } else {
      nodes.push(node);
    }
  });
  return Fragment.fromArray(nodes);
}

function pastedMessageAsFieldHTML(html: string, view: EditorView) {
  const {schema} = view.state;
  const ownerDocument = view.dom.ownerDocument;
  const template = ownerDocument.createElement('template');
  template.innerHTML = html;
  const copied = getCopiedTextWithEntities(template.content);
  if(!copied) return html;

  try {
    const doc = copiedRichMessageDocument(copied.blocks, schema) ||
      schema.nodeFromJSON(telegramTextToTiptap(copied.text, entitiesFittingSchema(copied.entities, schema)));
    const slice = joiningSlice(blocksAt(doc, view.state.selection.$from, schema), schema);
    // * a table as a table's own copy writes it, its title in it: the field's markup is two tables to the paste
    // Use the schema serializer because serializeForClipboard reads the live selection. Slice metadata preserves the copied whitespace.
    const fragment = buildChatTableClipboardSerializer(schema, ownerDocument).serializeFragment(slice.content, {document: ownerDocument});
    (fragment.firstChild as Element).setAttribute('data-pm-slice', `${slice.openStart} ${slice.openEnd} []`);
    copied.element.replaceWith(fragment);
  } catch(err) {
    return html;
  }

  textPastes.set(view, 'message');
  queueMicrotask(() => textPastes.delete(view));
  return template.innerHTML;
}

export const ChatCopiedMessagePaste = Extension.create({
  name: 'chatCopiedMessagePaste',

  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        transformPastedHTML: pastedMessageAsFieldHTML
      }
    })];
  }
});

/** ProseMirror's plain-text reader without its folding of a run of line breaks into one. */
function parseClipboardTextLines(text: string, $context: ResolvedPos, view: EditorView) {
  const {schema} = view.state;
  const ownerDocument = view.dom.ownerDocument;
  const serializer = DOMSerializer.fromSchema(schema);
  const marks = $context.marks();
  const dom = ownerDocument.createElement('div');
  text.split(/\r\n?|\n/).forEach((line) => {
    const paragraph = dom.appendChild(ownerDocument.createElement('p'));
    if(line) paragraph.append(serializer.serializeNode(schema.text(line, marks), {document: ownerDocument}));
  });
  const parser = view.someProp('clipboardParser') || view.someProp('domParser') || ProseMirrorDOMParser.fromSchema(schema);
  return parser.parseSlice(dom, {preserveWhitespace: true, context: $context});
}

// tdesktop's test takes code and headings too, which its own copies never bring there; here a code block or a heading
// copied from this field, or from a page, is what it is: its `# comment` is no heading, its heading no line
const TEXT_ONLY_NODE_NAMES = new Set(['paragraph', 'text', 'hardBreak']);

/** The text of a slice of lines with no formatting: tdesktop's test of HTML that is only its text. */
function sliceOnlyText({content}: Slice) {
  let textOnly = true;
  content.descendants((node) => {
    if(!TEXT_ONLY_NODE_NAMES.has(node.type.name) || node.marks.length) textOnly = false;
    return textOnly;
  });
  return textOnly ? content.textBetween(0, content.size, '\n', '\n') : undefined;
}

export type TextPaste = {text: string, message: RichMessage.richMessage};

/**
 * Every text of the blocks with `marks` too, where its block takes them and its own marks let them: a pasted mark
 * stays (code in highlighted text is code), one of the place's that cannot stand with it goes
 */
export function withMarks(content: Fragment, marks: readonly Mark[]): Fragment {
  if(!marks.length) return content;
  const nodes: ProseMirrorNode[] = [];
  content.forEach((node) => {
    if(node.isText) {
      nodes.push(node.mark(marks.reduce((set, mark) => set.some(({type}) => (
        type !== mark.type && (type.excludes(mark.type) || mark.type.excludes(type))
      )) ? set : mark.addToSet(set), node.marks)));
    } else {
      const allowed = marks.filter((mark) => node.type.allowsMarkType(mark.type));
      nodes.push(node.copy(withMarks(node.content, node.isTextblock ? allowed : marks)));
    }
  });
  return Fragment.fromArray(nodes);
}

/**
 * Markdown as what it formats, where the field holds a rich message, as it goes into tdesktop's editor. Closed but
 * for a paragraph at an edge: inserted as it is (ProseMirror opens a text paste's slice as wide as it can).
 */
export function pastedMarkdownSlice({text, message}: TextPaste, view: EditorView) {
  const {schema, storedMarks, selection: {$from: $context, $to}} = view.state;
  // into a line or a heading, or over the whole document (Select All); never into a table, code or a caption
  const into = $context.parent.type;
  if(!schema.nodes.table || ($context.depth && into !== schema.nodes.paragraph && into !== schema.nodes.heading) || isInTable(view.state)) return;
  const doc = richMessageDocument(message, schema);
  if(!doc) return;

  const {start, end} = pastedEdges(text);
  // a closed edge splits the line it is pasted into, which is a line break of the paste's: one at an edge of the line
  // splits nothing
  const emptyLines = (breaks: number, atEdge: boolean) => Fragment.fromArray(
    Array.from({length: Math.max(0, breaks - (atEdge ? 0 : 1))}, () => schema.nodes.paragraph.create())
  );
  // the marks where it goes, as a paste of text takes them: one into a spoiler stays hidden
  let content = withMarks(doc.content, storedMarks ?? $context.marks());
  const withSpaces = (paragraph: ProseMirrorNode, before: string, after: string) => paragraph.copy(
    (before ? Fragment.from(schema.text(before)) : Fragment.empty)
    .append(paragraph.content)
    .append(after ? Fragment.from(schema.text(after)) : Fragment.empty)
  );
  const first = content.firstChild;
  if(start.spaces && first && first.type === schema.nodes.paragraph) {
    content = content.replaceChild(0, withSpaces(first, start.spaces, ''));
  }
  const last = content.lastChild;
  if(end.spaces && last && last.type === schema.nodes.paragraph) {
    content = content.replaceChild(content.childCount - 1, withSpaces(last, '', end.spaces));
  }
  content = emptyLines(start.breaks, !$context.parentOffset)
  .append(content)
  .append(emptyLines(end.breaks, $to.parentOffset === $to.parent.content.size));
  return joiningSlice(content, schema, {start: !start.breaks, end: !end.breaks});
}

// ProseMirror asks `handlePaste` after reading the clipboard, and never for a drop.
const textPastes = new WeakMap<EditorView, {text: string, plain: boolean} | 'message'>();

/**
 * The Markdown of the paste `handlePaste` is asked about, with its text, unless pasted as plain text or into code:
 * the clipboard's text, or the text beside HTML that shows nothing else (`slice`, what ProseMirror made of it) when
 * that is Markdown too — tdesktop's `markdownForLiteralHtmlImport`, its own field copying text alone where this one
 * copies HTML.
 */
export function takeTextPaste(
  view: EditorView,
  event: ClipboardEvent,
  slice: Slice,
  options: ChatInputEditorOptions
): TextPaste | 'literal' | undefined {
  const read = textPastes.get(view);
  textPastes.delete(view);
  if(read === 'message') return isInTable(view.state) ? undefined : 'literal';
  // The table plugin fills every selected cell with the pasted text.
  if(read?.plain) return view.state.selection instanceof CellSelection ? undefined : 'literal';
  if(!options.onTextPaste || options.takesTextPaste?.() === false) return;
  const limits = options.richMessageLimits?.();
  const {storedMarks, selection: {$from}} = view.state;
  if($from.parent.type.spec.code || (storedMarks ?? $from.marks()).some(keepsMarkdownText)) return;
  // source code copied from VS Code goes to the code block's own reading of it, with its language
  if(event.clipboardData?.getData('vscode-editor-data')) return;
  if(read) {
    const message = parsePastedMarkdown(read.text, limits);
    return message ? {text: read.text, message} : undefined;
  }
  const shown = sliceOnlyText(slice);
  const text = shown !== undefined && event.clipboardData?.getData('text/plain');
  const message = text && parsePastedMarkdown(text, limits);
  if(!message) return;
  // the Markdown is in what the HTML shows, not only in the text beside it (`<h2>` with `# ` for those that read none)
  const same = normalizeLineBreaks(shown).trim() === normalizeLineBreaks(text).trim();
  return same || parsePastedMarkdown(shown, limits) ? {text, message} : undefined;
}

/** Listed before `ChatTableClipboard`, so its plugin reads only what is not a table. */
export const ChatTextPaste = Extension.create({
  name: 'chatTextPaste',

  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        clipboardTextParser: (text, $context, plain, view) => {
          textPastes.set(view, {text, plain});
          queueMicrotask(() => textPastes.delete(view));
          return parseClipboardTextLines(text, $context, view);
        }
      }
    })];
  }
});

export function createChatInputRichClipboardPlugin(ownerDocument: Document = document) {
  return new Plugin({
    props: {
      transformPastedHTML: (html) => normalizeChatInputRichClipboardHTML(html, ownerDocument)
    }
  });
}

export const ChatInputRichClipboard = Extension.create({
  name: 'chatInputRichClipboard',

  addProseMirrorPlugins() {
    return [createChatInputRichClipboardPlugin()];
  }
});
