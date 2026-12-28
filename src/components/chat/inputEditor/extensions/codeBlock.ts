import {getRenderedAttributes, mergeAttributes} from '@tiptap/core';
import CodeBlock from '@tiptap/extension-code-block';
import {type CodeLanguage, CodeLanguageAliases, highlightCode, resolveCodeLanguage} from '@/codeLanguages';
import makeIcon from '@components/icon';
import {instantViewStyles} from '@components/instantViewFormatting';
import {copyCode} from '@components/pressCodeBlock';
import {
  CODE_LANGUAGE_DETECTION_META,
  getDetectedCodeBlockLanguage,
  getDisplayedAutoCodeBlockLanguage,
  withDetectedCodeBlockLanguage
} from '@components/chat/inputEditor/codeLanguage';
import clamp from '@helpers/number/clamp';
import getCommonPrefixLength from '@helpers/string/commonPrefixLength';
import {createCodeHeaderButton} from '@helpers/dom/codeBlockClick';
import exceptKeys from '@helpers/object/exceptKeys';
import classNames from '@helpers/string/classNames';
import I18n from '@lib/langPack';
import CoalescedRefresh from '@appManagers/utils/coalescedRefresh';
import {setElementAttributes} from '@components/chat/inputEditor/extensions/nodeViewHelpers';

const CODE_AUTO_DETECTION_DELAY = 400;

/**
 * Writes `after` over the highlighted text of `element` in place, its tokens kept around the edit, until the worker
 * highlights it anew: set as plain text, a long block loses its colours for a few frames on every key.
 */
function patchHighlightedText(element: HTMLElement, after: string) {
  const before = element.textContent ?? '';
  const start = getCommonPrefixLength(before, after);
  const shortest = Math.min(before.length, after.length);
  let end = 0;
  while(end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) ++end;
  const removeTo = before.length - end;
  let insert: string | undefined = after.slice(start, after.length - end);

  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for(let node = walker.nextNode() as Text | null, offset = 0; node && offset <= removeTo; node = walker.nextNode() as Text | null) {
    const {length} = node;
    const from = clamp(start - offset, 0, length);
    const to = clamp(removeTo - offset, 0, length);
    // * typed at the end of a token, the text goes on in its colour
    if(insert !== undefined && start <= offset + length) {
      node.replaceData(from, to - from, insert);
      insert = undefined;
    } else if(from < to) {
      node.deleteData(from, to - from);
    }

    offset += length;
  }

  if(insert !== undefined) {
    element.textContent = after;
  }
}

export const ChatCodeBlock = CodeBlock.extend({
  // Take the code-block keys before StarterKit's default keymap handles them.
  priority: 101,

  addKeyboardShortcuts() {
    // Tiptap's toggle, Mod-Alt-c, is Cmd+Option+C on a Mac, DevTools' inspect: a block is ``` or the toolbar's
    return exceptKeys(this.parent?.() ?? {}, ['Mod-Alt-c']);
  },

  addAttributes() {
    return {
      detectedLanguage: {default: '', rendered: false},
      detectedLanguageCode: {default: '', rendered: false},
      joinAfter: {default: false, rendered: false},
      joinBefore: {default: false, rendered: false},
      language: {default: '', rendered: false}
    };
  },

  parseHTML() {
    return [{
      tag: 'pre',
      // ahead of inline code's `[data-markup*="monospace"]`, which this block's own markup carries too
      priority: 51,
      preserveWhitespace: 'full',
      contentElement: (element) => element.querySelector('code') || element,
      getAttrs: (element) => {
        const languageClass = [...(element.firstElementChild?.classList || [])]
        .find((className) => className.startsWith('language-'));
        return {
          joinAfter: element.hasAttribute('data-join-after'),
          joinBefore: element.hasAttribute('data-join-before'),
          language: element.getAttribute('data-language') || languageClass?.slice('language-'.length) || ''
        };
      }
    }];
  },

  renderHTML({node, HTMLAttributes}) {
    const language = `${node.attrs.language || ''}`;
    return ['pre', mergeAttributes(HTMLAttributes, {
      'class': 'chat-input-code-block code quote-like quote-like-border',
      'data-language': language,
      'data-markup': 'markup-monospace',
      'data-join-after': node.attrs.joinAfter ? '' : undefined,
      'data-join-before': node.attrs.joinBefore ? '' : undefined
    }), ['code', {class: 'code-code'}, 0]];
  },

  addNodeView() {
    return ({editor, getPos, node: initialNode}) => {
      let node = initialNode;
      let renderedAttributeNames = new Set<string>();
      const dom = document.createElement('div');
      const pre = document.createElement('pre');
      const header = document.createElement('div');
      const picker = document.createElement('button');
      const pickerLabel = document.createElement('span');
      const pickerArrow = makeIcon('down', 'inline-icon', 'inline-icon-right');
      const copyButton = createCodeHeaderButton('copy_alt', 'code-header-copy', 'Copy');
      const content = document.createElement('div');
      const highlightedContent = document.createElement('code');
      const contentDOM = document.createElement('code');

      dom.className = classNames(instantViewStyles.Padding, instantViewStyles.PreformattedWrapper);
      pre.className = 'chat-input-code-block code quote-like quote-like-border';
      pre.dataset.markup = 'markup-monospace';
      header.className = 'code-header';
      header.contentEditable = 'false';
      picker.type = 'button';
      picker.className = 'code-header-name chat-input-code-language-picker';
      picker.dataset.codeLanguagePicker = '';
      pickerLabel.className = 'chat-input-code-language-label';
      picker.setAttribute(
        'aria-label',
        I18n.format('Chat.Input.Editor.CodeLanguage.Choose', true)
      );
      picker.append(pickerLabel, pickerArrow);
      copyButton.contentEditable = 'false';
      copyButton.addEventListener('mousedown', (event) => {
        if(event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
      });
      copyButton.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        copyCode(contentDOM);
      });
      content.className = 'code-content';
      highlightedContent.className = 'chat-input-code-highlight';
      highlightedContent.contentEditable = 'false';
      highlightedContent.setAttribute('aria-hidden', 'true');
      contentDOM.className = 'code-code';
      header.append(picker, copyButton);
      content.append(highlightedContent, contentDOM);
      pre.append(header, content);
      dom.append(pre);
      let highlightGeneration = 0;
      // * the edit the highlighted layer shows a highlight of: an edit that gets none shows its text plain
      let highlightedGeneration = 0;
      let autoHighlightTimeout = 0;
      // * one highlight on its way at a time, and the newest edit's waiting: one for every key would keep the worker on
      // * versions of the block nobody sees any more
      const highlights = new CoalescedRefresh<true>();
      let destroyed = false;

      const applyDetectedLanguage = (language: string, source: string) => {
        let position: number | undefined;
        try {
          position = getPos();
        } catch{
          return;
        }
        if(typeof(position) !== 'number') return;

        const currentNode = editor.state.doc.nodeAt(position);
        if(
          currentNode?.type.name !== 'codeBlock' ||
          currentNode.attrs.language ||
          currentNode.textContent !== source ||
          getDetectedCodeBlockLanguage(currentNode.attrs, source) === language
        ) {
          return;
        }

        const transaction = editor.state.tr.setNodeMarkup(
          position,
          undefined,
          withDetectedCodeBlockLanguage(currentNode.attrs, language, source)
        );
        transaction.setMeta(CODE_LANGUAGE_DETECTION_META, true);
        transaction.setMeta('addToHistory', false);
        editor.view.dispatch(transaction);
      };

      const renderHighlight = () => {
        const generation = ++highlightGeneration;
        window.clearTimeout(autoHighlightTimeout);
        const language = `${node.attrs.language || ''}`;
        const source = node.textContent;
        const auto = !language;
        const detectedLanguage = auto ?
          getDisplayedAutoCodeBlockLanguage(node.attrs) :
          '';
        const currentDetectedLanguage = auto ?
          getDetectedCodeBlockLanguage(node.attrs, source) :
          '';
        const knownLanguage = resolveCodeLanguage(language);
        const highlighted = (auto || !!knownLanguage) && import.meta.env.MODE !== 'test';
        contentDOM.classList.toggle('chat-input-code-editable-highlighted', highlighted);
        highlightedContent.hidden = !highlighted;
        if(!highlighted) {
          highlightedContent.replaceChildren();
          return;
        }

        const blank = !source.trim();
        if(highlightedContent.childElementCount && !blank) {
          patchHighlightedText(highlightedContent, source);
        } else {
          highlightedContent.textContent = source;
        }

        if(blank) return;

        const isCurrent = () => !destroyed && generation === highlightGeneration;
        // * without `codeLanguage` the language is detected (Auto)
        const applyHighlight = (codeLanguage?: CodeLanguage) => {
          if(!isCurrent()) return;
          void highlights.run(true, async() => {
            if(!isCurrent()) return;
            const highlight = await highlightCode(source, codeLanguage);
            if(!isCurrent()) return;
            if(highlight) {
              highlightedContent.innerHTML = highlight.html;
              highlightedGeneration = generation;
              if(!codeLanguage) applyDetectedLanguage(highlight.language, source);
            } else if(highlightedGeneration !== generation) {
              highlightedContent.textContent = source;
            }
          }, true);
        };

        if(!auto) {
          applyHighlight(knownLanguage);
          return;
        }

        const detectedCodeLanguage = detectedLanguage && resolveCodeLanguage(detectedLanguage);
        if(detectedCodeLanguage) applyHighlight(detectedCodeLanguage);
        if(currentDetectedLanguage) return;
        autoHighlightTimeout = window.setTimeout(
          () => applyHighlight(),
          CODE_AUTO_DETECTION_DELAY
        );
      };

      const update = (updatedNode: typeof node) => {
        if(updatedNode.type !== node.type) return false;
        node = updatedNode;
        const attributes = getRenderedAttributes(node, editor.extensionManager.attributes);
        renderedAttributeNames.forEach((name) => {
          if(!(name in attributes)) pre.removeAttribute(name);
        });
        setElementAttributes(pre, attributes);
        renderedAttributeNames = new Set(Object.keys(attributes));
        pre.className = classNames(
          typeof(attributes.class) === 'string' ? attributes.class : '',
          'chat-input-code-block code quote-like quote-like-border'
        );
        pre.dataset.markup = 'markup-monospace';
        const language = `${node.attrs.language || ''}`;
        const autoLabel = I18n.format('Chat.Input.Editor.CodeLanguage.Auto', true);
        const detectedLanguage = getDisplayedAutoCodeBlockLanguage(node.attrs);
        pre.dataset.language = language;
        pickerLabel.textContent = CodeLanguageAliases[language.toLowerCase()] ||
          language ||
          (detectedLanguage ? `${detectedLanguage} (${autoLabel})` : autoLabel);
        renderHighlight();
        return true;
      };
      update(node);

      return {
        dom,
        contentDOM,
        update,
        ignoreMutation: (mutation) => (
          !contentDOM.contains(mutation.target) ||
          mutation.type === 'attributes'
        ),
        destroy: () => {
          destroyed = true;
          ++highlightGeneration;
          window.clearTimeout(autoHighlightTimeout);
          highlights.clear();
        }
      };
    };
  }
});
