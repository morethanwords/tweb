import type {MessageEntity} from '@layer';
import type {
  ChatInputEditor,
  ChatInputEditorSelection
} from '@components/chat/inputEditor/types';
import captureInputContent from '@components/chat/inputEditor/captureInputContent';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import {
  type CreateLinkPopupOptions,
  getCreateLinkPopupOptionsForSelection
} from '@components/popups/createLinkModel';

async function requestCreateLink(options: CreateLinkPopupOptions) {
  let showCreateLinkPopup: typeof import('@components/popups/createLink')['default'];
  try {
    ({default: showCreateLinkPopup} = await import('@components/popups/createLink'));
  } catch{
    return;
  }

  return showCreateLinkPopup(options).catch((): undefined => undefined);
}

export async function openCreateLinkPopupForEditor(
  editor: ChatInputEditor,
  selection: ChatInputEditorSelection = editor.captureSelection(),
  isContextCurrent: () => boolean = () => true
) {
  const input = editor.input;
  const contentIsCurrent = captureInputContent(input, editor);
  const isCurrent = () => isContextCurrent() && input.isConnected && contentIsCurrent(getChatInputEditor(input));
  if(!isCurrent() || selection.revision !== undefined &&
    selection.revision !== editor.captureSelection().revision) return false;
  editor.restoreSelection(selection, false);
  const selectedLink = editor.getSelectedLink();

  const options = getCreateLinkPopupOptionsForSelection(selectedLink, editor.getSelectedText());
  const result = await requestCreateLink(options);
  if(!result || !isCurrent()) return false;

  editor.restoreSelection(selection, false);
  if(result.text === options.text) {
    if(selectedLink) return editor.updateLinkRange(selectedLink.from, selectedLink.to, result.url);
    if(!editor.applyMarkup({type: 'link', href: result.url})) return false;
    if(selection.type === 'all') editor.focusAtEnd(false);
    else if(!selection.type) editor.restoreSelection({from: selection.to, to: selection.to}, false);
    return true;
  }

  const entities: MessageEntity[] = [{
    _: 'messageEntityTextUrl',
    length: result.text.length,
    offset: 0,
    url: result.url
  }];
  return selectedLink ?
    editor.replaceDocumentRange(selectedLink.from, selectedLink.to, result.text, entities) :
    editor.replaceSelection(result.text, entities);
}

export default function openCreateLinkPopupForInput(input: HTMLElement) {
  const editor = getChatInputEditor(input);
  if(!editor?.supportsMarkup('link')) return Promise.resolve(false);
  if(editor.requestLinkEditor()) return Promise.resolve(true);
  return openCreateLinkPopupForEditor(editor);
}
