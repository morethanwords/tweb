// @vitest-environment ./src/tests/domEnv.ts
import {closePopups, countPopupsAsDrawn, settlePopups} from '@/tests/mocks/popupTimers';
import showPeerPopup, {PopupPeerButton} from '@components/popups/peer';
import PopupElement from '@components/popups/indexTsx';
import pressKey from '@/tests/helpers/pressKey';

vi.mock('@lib/apiManagerProxy', async() => {
  const {createApiManagerProxyMock} = await import('@/tests/mocks/apiManagerProxy');
  return {default: createApiManagerProxyMock()};
});

describe('Enter in a window of buttons', () => {
  countPopupsAsDrawn();
  beforeEach(() => void vi.useFakeTimers());
  afterEach(closePopups);

  const open = async(buttons: PopupPeerButton[]) => {
    showPeerPopup('popup-confirmation', {titleLangKey: 'AppName', descriptionRaw: 'The bot answers', buttons});
    await settlePopups();
  };

  const pressEnter = async(options?: KeyboardEventInit) => {
    pressKey(document.body, 'Enter', options);
    await settlePopups();
  };

  test('presses the only one', async() => {
    const callback = vi.fn();
    await open([{langKey: 'OK', isCancel: true, callback}]);
    await pressEnter({repeat: true}); // held since before the window opened
    expect(callback).not.toHaveBeenCalled();
    await pressEnter();
    expect(callback).toHaveBeenCalledTimes(1);
    expect(PopupElement.POPUPS).toHaveLength(0);
  });

  test('presses the one that is not Cancel', async() => {
    const confirm = vi.fn(), cancel = vi.fn();
    await open([{langKey: 'OK', callback: confirm}, {langKey: 'Cancel', isCancel: true, callback: cancel}]);
    await pressEnter();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });
});
