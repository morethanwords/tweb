import type {ChatInputEditor} from '@components/chat/inputEditor/types';

export default function captureInputContent(input: HTMLElement, editor?: ChatInputEditor) {
  const revision = editor?.captureSelection().revision;
  const html = !editor ? input.innerHTML : undefined;
  return (currentEditor?: ChatInputEditor) => currentEditor === editor && (
    editor ? editor.captureSelection().revision === revision : input.innerHTML === html
  );
}
