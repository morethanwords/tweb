import MarkupTooltip from '@components/chat/markupTooltip';
import cancelEvent from '@helpers/dom/cancelEvent';
import {MarkdownType} from '@helpers/dom/getRichElementValue';
import isSelectionEmpty from '@helpers/dom/isSelectionEmpty';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import openCreateLinkPopupForInput from '@components/popups/createLinkForInput';
import {matchNonMetaKey} from '@helpers/shortcutListener';
import {IS_APPLE} from '@environment/userAgent';

/** Formatting is applied by the editor mounted on the input (every formattable field mounts one), so there is no second implementation to keep in step. */
export function applyMarkdown({input, type, href, dateSuffix}: {
  input: HTMLElement,
  type: MarkdownType,
  href?: string,
  dateSuffix?: string
}) {
  const editor = getChatInputEditor(input);
  if(!editor) return false;

  const applied = editor.applyMarkup({type, href, dateSuffix});
  MarkupTooltip.getInstance().setActiveMarkupButton();
  return applied;
}

/**
 * Whether only the modifier of the editor's shortcuts is held: Ctrl, or Cmd on a Mac. Anything on top of it is
 * not the editor's: with Shift or Alt the keys are the browser's (Ctrl+Shift+I its DevTools, Ctrl+Shift+P a
 * private window, Cmd+Option+U the page's source), Ctrl on a Mac is the system's text editing (Ctrl+K deletes
 * to the end of the line), and Ctrl+Alt on Windows is AltGr typing a letter (the Polish ś)
 */
export function isEditorShortcutModifier(e: KeyboardEvent) {
  return (IS_APPLE ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey;
}

const FORMAT_KEYS: {[letter: string]: MarkdownType} = {
  'b': 'bold',
  'i': 'italic',
  'u': 'underline',
  's': 'strikethrough',
  'k': 'link'
};

export function handleMarkdownShortcut(input: HTMLElement, e: KeyboardEvent) {
  if(!isEditorShortcutModifier(e)) return;
  const letter = Object.keys(FORMAT_KEYS).find((letter) => matchNonMetaKey(e, letter));
  if(!letter) return;
  const markdownType = FORMAT_KEYS[letter];
  const selection = input.ownerDocument.defaultView?.getSelection();
  if(!selection || isSelectionEmpty(selection)) return;

  if(markdownType === 'link') {
    // a field that declared no links leaves Ctrl+K to the browser
    if(!getChatInputEditor(input)?.supportsMarkup('link')) return;
    void openCreateLinkPopupForInput(input);
  } else if(!applyMarkdown({input, type: markdownType}) && markdownType === 'strikethrough') {
    // nor is Ctrl+S, the browser's Save, taken where there is no strikethrough to make; Ctrl+B, I and U
    // format a contenteditable by themselves, past the field's schema, and stay cancelled
    return;
  }

  cancelEvent(e);
}
