import createChatInputEditor from '@components/chat/inputEditor';
import isSendShortcutPressed, {isNewLineShortcutPressed, leaveSendShortcut} from '@helpers/dom/isSendShortcutPressed';
import {openCreateLinkPopupForEditor} from '@components/popups/createLinkForInput';
import getInputFormattingTypes from '@helpers/dom/getInputFormattingTypes';

/** The caller owns it: `destroy` it before the field it is mounted on goes away. */
export default function attachPlainMessageEditor(
  input: HTMLElement,
  options: {
    /**
     * The field's popup sends on the send shortcut (`confirmShortcutIsSendShortcut`): the shortcut
     * breaks no line, and the event is marked so the popup still sends on it.
     */
    leaveSendShortcut?: boolean,
    /** After every change of the document or the selection (a microtask later) */
    onStateChange?: () => void
  } = {}
) {
  // The view writes its own `contenteditable` onto the element, so a field that
  // was built read-only says so through the attribute it publishes for that.
  const editable = input.getAttribute('aria-readonly') !== 'true';
  const singleLine = !!input.dataset.noLinebreaks;
  const editor = createChatInputEditor(input, {
    onKeyDown: (event) => {
      // A one-line field takes no line break, and the editor prevents Enter's default on
      // keydown — where the field used to do it on keypress, after everyone else's keydown
      // listener. Leave the Enter to what the field is in: a poll option moving to the next
      // one, a popup confirming on it (the checklist's Create).
      if(singleLine && event.key === 'Enter' && !event.defaultPrevented) leaveSendShortcut(event);
      if(!options.leaveSendShortcut) return false;
      // taken already (a suggestion picked with Enter): nothing is left for the popup to send on
      if(event.defaultPrevented || !isSendShortcutPressed(event)) return false;
      leaveSendShortcut(event);
      // An Android keyboard may break the line with an edit alone, of which ProseMirror makes an Enter for its own
      // handlers: the popup has to hear it as well
      if(!event.target) input.dispatchEvent(event);
      return true;
    },
    enableBlockSelection: false,
    formatting: getInputFormattingTypes(input),
    // where Enter sends, the new-line shortcut is the field's Enter, as in the chat input: a second
    // one leaves a quote that ends the caption, a third leaves code
    isNewLineShortcutPressed: options.leaveSendShortcut ? isNewLineShortcutPressed : undefined,
    onLinkEditor: (selection) => void openCreateLinkPopupForEditor(editor, selection),
    onStateChange: options.onStateChange,
    plainOnly: true,
    singleLine
  });
  if(!editable) editor.setEditable(false);

  return editor;
}
