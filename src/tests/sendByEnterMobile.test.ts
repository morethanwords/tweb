// @vitest-environment ./src/tests/domEnv.ts
import {setAppSettingsSilent} from '@stores/appSettings';
import isSendShortcutPressed, {getSendEnterKeyHint, isNewLineShortcutPressed} from '@helpers/dom/isSendShortcutPressed';

vi.mock('@environment/userAgent', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@environment/userAgent')>()),
  IS_MOBILE: true,
  IS_ANDROID: true
}));

const enter = (init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', {key: 'Enter', ...init});

describe('Enter on a phone', () => {
  beforeEach(() => {
    setAppSettingsSilent('sendShortcut', 'enter');
    setAppSettingsSilent('sendByEnterMobile', undefined);
  });

  it('breaks the line until "Send by Enter" is turned on', () => {
    expect(isSendShortcutPressed(enter())).toBeFalsy();
    expect(isSendShortcutPressed(enter({ctrlKey: true}))).toBeFalsy();
    expect(isNewLineShortcutPressed(enter({shiftKey: true}))).toBe(false);
    expect(getSendEnterKeyHint()).toBe('');
  });

  it('sends once it is on, whatever the desktop shortcut is', () => {
    setAppSettingsSilent('sendByEnterMobile', true);
    setAppSettingsSilent('sendShortcut', 'ctrlEnter');
    expect(isSendShortcutPressed(enter())).toBe(true);
    expect(isSendShortcutPressed(enter({isComposing: true}))).toBeFalsy();
    expect(isSendShortcutPressed(enter({shiftKey: true}))).toBeFalsy();
    expect(isNewLineShortcutPressed(enter({shiftKey: true}))).toBe(true);
    expect(getSendEnterKeyHint()).toBe('send');
  });
});
