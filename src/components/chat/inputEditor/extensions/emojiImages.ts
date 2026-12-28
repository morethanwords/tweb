import {Extension} from '@tiptap/core';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import {Plugin, PluginKey, type Transaction} from '@tiptap/pm/state';
import {AddMarkStep, RemoveMarkStep} from '@tiptap/pm/transform';
import {Decoration, DecorationSet} from '@tiptap/pm/view';
import {areAllEmojiNative, getEmojiImageUrl, getImageEmojis} from '@lib/richTextProcessor/emojiImage';
import {COPIED_ATTRIBUTE} from '@helpers/prepareTextWithEntitiesForCopying';

export const CHAT_INPUT_EMOJI_IMAGE_CLASS = 'chat-input-emoji-image';
const CHAT_INPUT_EMOJI_IMAGE_SELECTED_CLASS = 'chat-input-emoji-image-selected';
const CHAT_INPUT_EMOJI_IMAGE_REST_CLASS = 'chat-input-emoji-image-rest';

const EMOJI_IMAGE_TAG_REG_EXP = /<img\b[^>]*>/gi;
const EMOJI_IMAGE_CLASS_REG_EXP = /\sclass\s*=\s*(?:"[^"]*\bemoji-image\b[^"]*"|'[^']*\bemoji-image\b[^']*')/i;
const EMOJI_IMAGE_ALT_REG_EXP = /\salt\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/i;

/**
 * One emoji can be split over text nodes whose marks differ (a skin tone in bold): it is the run
 * of adjacent text that is scanned, and a match crossing a node boundary is drawn once — the
 * image on its first part, the parts after it folded away.
 */
function addRunDecorations(text: string, start: number, boundaries: number[], decorations: Decoration[]) {
  for(const {index, emoji, unicode} of getImageEmojis(text)) {
    const from = start + index;
    const to = from + emoji.length;
    const ends = [...boundaries.filter((boundary) => boundary > from && boundary < to), to];
    decorations.push(Decoration.inline(from, ends[0], {
      'class': CHAT_INPUT_EMOJI_IMAGE_CLASS,
      'style': `background-image: url("${getEmojiImageUrl(unicode)}")`
    }, {emojiImage: unicode}));
    for(let index = 1; index < ends.length; ++index) {
      decorations.push(Decoration.inline(ends[index - 1], ends[index], {class: CHAT_INPUT_EMOJI_IMAGE_REST_CLASS}));
    }
  }
}

function addTextblockDecorations(block: ProseMirrorNode, contentStart: number, decorations: Decoration[]) {
  // code shows what was typed, character by character
  if(block.type.spec.code) return;
  // a textblock holds inline nodes only, and adjacent text nodes have adjacent positions
  let text = '', start = 0;
  const boundaries: number[] = [];
  const flush = () => {
    if(text) addRunDecorations(text, start, boundaries, decorations);
    text = '';
    boundaries.length = 0;
  };
  block.forEach((node, offset) => {
    const position = contentStart + offset;
    // an inline atom (a custom emoji, a break) or code ends a run
    if(!node.isText || node.marks.some((mark) => mark.type.spec.code)) return flush();
    if(text) boundaries.push(position);
    else start = position;
    text += node.text;
  });
  flush();
}

function textblocksTouching(doc: ProseMirrorNode, from: number, to: number, blocks: Map<number, ProseMirrorNode>) {
  // a change that only removed something is a point: widen it to the textblocks on either side
  doc.nodesBetween(Math.max(0, from - 1), Math.min(doc.content.size, to + 1), (node, position) => {
    if(!node.isTextblock) return true;
    blocks.set(position, node);
    return false;
  });
}

/** Where the transaction changed content, in the coordinates of the document it produced. */
function changedTextblocks(transaction: Transaction) {
  const blocks = new Map<number, ProseMirrorNode>();
  const {mapping, doc, steps} = transaction;
  steps.forEach((step, index) => {
    const rest = mapping.slice(index + 1);
    mapping.maps[index].forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      textblocksTouching(doc, rest.map(newStart, -1), rest.map(newEnd, 1), blocks);
    });
    // a mark added or removed moves nothing, so its map is empty — yet code in or out changes
    // whether an emoji is drawn, and a mark can split one emoji over text nodes or join it back
    if(step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
      textblocksTouching(doc, rest.map(step.from, -1), rest.map(step.to, 1), blocks);
    }
  });
  return blocks;
}

const getDecorationKey = ({from, to, spec}: Decoration) => `${from} ${to} ${spec.emojiImage}`;

/** Those of `decorations` that are not among `others` */
function decorationsBeside(decorations: Decoration[], others: Decoration[]) {
  const keys = new Set(others.map(getDecorationKey));
  return decorations.filter((decoration) => !keys.has(getDecorationKey(decoration)));
}

function decorateDocument(doc: ProseMirrorNode) {
  const decorations: Decoration[] = [];
  doc.descendants((node, position) => {
    if(!node.isTextblock) return true;
    addTextblockDecorations(node, position + 1, decorations);
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

export const chatEmojiImagesKey = new PluginKey<DecorationSet>('chatEmojiImages');

/**
 * The app draws emoji as its own images wherever the platform's font would not
 * (everywhere but Apple's, and there the versions its font lacks), and a field
 * has to show them as the message will. The document keeps the emoji as text —
 * caret, selection, IME and the clipboard stay the browser's — and only the
 * view paints the image over a glyph it makes transparent.
 *
 * Only the textblocks a transaction touched are scanned again: this runs on
 * every keystroke of the chat input.
 */
export const ChatEmojiImages = Extension.create({
  name: 'chatEmojiImages',

  addProseMirrorPlugins() {
    if(areAllEmojiNative()) return [];
    return [new Plugin<DecorationSet>({
      key: chatEmojiImagesKey,
      state: {
        init: (_config, {doc}) => decorateDocument(doc),
        apply(transaction, decorations) {
          if(!transaction.docChanged) return decorations;
          decorations = decorations.map(transaction.mapping, transaction.doc);
          changedTextblocks(transaction).forEach((block, position) => {
            const fresh: Decoration[] = [];
            addTextblockDecorations(block, position + 1, fresh);
            const drawn = decorations.find(position, position + block.nodeSize);
            // `remove` compares every decoration it is given with every one in the set: it is given only those that changed
            decorations = decorations
            .remove(decorationsBeside(drawn, fresh))
            .add(transaction.doc, decorationsBeside(fresh, drawn));
          });
          return decorations;
        }
      },
      props: {
        // * an emoji a message draws as a picture of it (wrapRichText's `emoji-image`, where this plugin
        // * draws them too) is the emoji its alt says: a copy of several messages carries the chat's own
        // * HTML, whose pictures the field would drop
        // * The HTML is rewritten tag by tag, not reserialized: a paste plugin after this one tells a whole
        // * copied document (`<html>`) from a fragment of it. A message the chat's Copy put on the clipboard
        // * with its text and entities (`COPIED_ATTRIBUTE`) is pasted from those, which the shape of its
        // * HTML vouches for, pictures included: left as it is
        transformPastedHTML: (html) => html.includes('emoji-image') && !html.includes(COPIED_ATTRIBUTE) ?
          html.replace(EMOJI_IMAGE_TAG_REG_EXP, (tag) => {
            if(!EMOJI_IMAGE_CLASS_REG_EXP.test(tag)) return tag;
            const alt = tag.match(EMOJI_IMAGE_ALT_REG_EXP);
            // an attribute's value is escaped as text is, but for `<`, which no emoji has
            return alt ? alt[1] ?? alt[2] : tag;
          }) :
          html,
        decorations: (state) => {
          const decorations = chatEmojiImagesKey.getState(state);
          const {from, to, empty} = state.selection;
          if(!decorations || empty) return decorations;
          // the glyph under an image is transparent, and the browser paints the selection
          // only behind a glyph: a selected emoji would be a hole in it without this
          const selected = decorations.find(from, to, (spec) => spec.emojiImage)
          .filter((decoration) => decoration.from >= from && decoration.to <= to);
          if(!selected.length) return decorations;
          return decorations.add(state.doc, selected.map((decoration) => Decoration.inline(
            decoration.from,
            decoration.to,
            {class: CHAT_INPUT_EMOJI_IMAGE_SELECTED_CLASS}
          )));
        }
      }
    })];
  }
});
