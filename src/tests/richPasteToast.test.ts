// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@/tests/mocks/chatInputEditorNodes';
import {RichMessageInputController} from '@components/richMessageInput';
import onRichMessageInputTextPaste from '@components/richMessageInput/richPaste';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const mocks = vi.hoisted(() => ({toasts: [] as {hide: ReturnType<typeof vi.fn>}[]}));

// as with animations off: the toast shown before goes, its `onHide` called, before the next one is there
vi.mock('@components/chat/chatToast', () => {
  let current: (() => void) | undefined;
  return {
    shownChatToast: () => current,
    default: ({onHide}: {onHide: () => void}) => {
      current?.();
      const hide = vi.fn(() => {
        if(current !== hide) return;
        current = undefined;
        onHide();
      });
      current = hide;
      mocks.toasts.push({hide});
      return {hide};
    }
  };
});

test('the toast of a paste goes once the field is cleared with no `input` event, after another paste too', () => {
  let revision = 1;
  const editor = {captureSelection: () => ({revision})} as any;
  const paste = () => onRichMessageInputTextPaste({id: 1, text: '**a**', markdown: true} as any, {
    editor,
    input: document.createElement('div'),
    isCurrent: () => true,
    currentEditor: () => editor,
    canOffer: false
  });
  const sync = () => RichMessageInputController.prototype.sync.call({
    media: undefined,
    toolbar: {update() {}},
    refreshAiVisibility() {}
  } as any);

  paste();
  ++revision;
  paste();
  const {hide} = mocks.toasts[1];
  sync();
  expect(hide).not.toHaveBeenCalled();

  ++revision;
  sync();
  expect(hide).toHaveBeenCalledTimes(1);
  sync();
  expect(hide).toHaveBeenCalledTimes(1);
});
