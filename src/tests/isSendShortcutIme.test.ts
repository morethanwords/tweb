import {setAppSettingsSilent} from '@stores/appSettings';
import {isNewLineShortcutPressed, default as isSendShortcutPressed} from '@helpers/dom/isSendShortcutPressed';

// The Enter that confirms an IME's candidate is not a send: WebKit reports it with isComposing already false
// (the composition has ended by then) and keyCode 229, the code of a key an IME has taken.

const enter = (init: KeyboardEventInit & {keyCode?: number} = {}) => {
  const event = new KeyboardEvent('keydown', {key: 'Enter', ...init});
  if(init.keyCode !== undefined) Object.defineProperty(event, 'keyCode', {value: init.keyCode});
  return event;
};

describe('Enter of an IME', () => {
  beforeEach(() => setAppSettingsSilent('sendShortcut', 'enter'));

  it('sends nothing while composing', () => {
    expect(isSendShortcutPressed(enter({isComposing: true}))).toBeFalsy();
  });

  it('sends nothing as WebKit reports the key that confirms a candidate', () => {
    expect(isSendShortcutPressed(enter({keyCode: 229}))).toBeFalsy();
  });

  it('sends as the Enter key', () => {
    expect(isSendShortcutPressed(enter({keyCode: 13}))).toBe(true);
  });

  it('breaks no line as WebKit reports the key that confirms a candidate', () => {
    setAppSettingsSilent('sendShortcut', 'ctrlEnter');
    expect(isNewLineShortcutPressed(enter({keyCode: 13}))).toBe(true);
    expect(isNewLineShortcutPressed(enter({keyCode: 229}))).toBeFalsy();
  });
});
