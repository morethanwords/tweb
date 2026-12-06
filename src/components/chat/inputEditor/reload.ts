import type {
  ChatInputEditor,
  ChatInputEditorOptions,
  CreateChatInputEditor
} from '@components/chat/inputEditor/types';
import {retainRichMediaPreviewDocument} from '@components/chat/inputEditor/mediaPreviewUrl';

export function createChatInputEditorReloadScheduler(input: HTMLElement, isComposing: () => boolean) {
  const appWindow = input.ownerDocument.defaultView;
  let timer: number;
  let pending: () => void;
  let destroyed = false;
  const onCompositionEnd = () => {
    appWindow.clearTimeout(timer);
    // The final DOM mutation can reach ProseMirror after compositionend.
    // Observe every composition, including one that ends just before HMR.
    timer = appWindow.setTimeout(() => {
      timer = undefined;
      if(isComposing()) return;
      const callback = pending;
      pending = undefined;
      callback?.();
    }, 30);
  };
  input.addEventListener('compositionend', onCompositionEnd);
  return {
    run(callback: () => void) {
      if(destroyed) return;
      if(isComposing() || timer !== undefined) pending = callback;
      else callback();
    },
    destroy() {
      destroyed = true;
      appWindow.clearTimeout(timer);
      pending = undefined;
      input.removeEventListener('compositionend', onCompositionEnd);
    }
  };
}

/** what the editors a field had before an editor counted of its document's changes: the count goes on from there */
const carriedRevisions = new WeakMap<ChatInputEditor, number>();

/**
 * A count of the changes of a field's document across the editors that hold it in turn: an editor put in another's
 * place (`reloadChatInputEditor`, one of another schema) takes the document as it is, which writes nothing, and the
 * count goes on in it. An editor's own count (`captureSelection().revision`) starts anew
 */
export function getFieldDocumentRevision(editor: ChatInputEditor) {
  return (carriedRevisions.get(editor) ?? 0) + editor.captureSelection().revision;
}

export default function reloadChatInputEditor(
  editor: ChatInputEditor,
  create: CreateChatInputEditor,
  options: ChatInputEditorOptions,
  snapshot = editor.snapshot()
) {
  const release = retainRichMediaPreviewDocument(snapshot.doc);
  const revision = getFieldDocumentRevision(editor);
  try {
    editor.destroy();
    const next = create(editor.input, options, snapshot);
    carriedRevisions.set(next, revision - next.captureSelection().revision);
    return next;
  } finally {
    release();
  }
}
