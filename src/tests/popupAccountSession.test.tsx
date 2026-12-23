import {afterEach, describe, expect, test, vi} from 'vitest';
import {closePopups, settlePopups} from '@/tests/mocks/popupTimers';
import {getAccountSession, setAccountSwitchingTo, setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import overlayCounter from '@helpers/overlayCounter';
import PopupElement, {createPopup} from '@components/popups/indexTsx';

const openPopup = () => createPopup(() => (
  <PopupElement>
    <PopupElement.Body>body</PopupElement.Body>
  </PopupElement>
));

describe('a popup and the account session it was asked in', () => {
  afterEach(async() => {
    setAccountSwitchingTo(undefined);
    await closePopups();
  });

  test('one asked for while a switch away runs is not shown, and holds no overlay', async() => {
    vi.useFakeTimers();
    setCurrentAccount(1);
    const overlays = overlayCounter.overlaysActive;

    setAccountSwitchingTo(2);
    openPopup();
    await settlePopups();
    expect(document.querySelector('.popup.active')).toBeNull();
    expect(PopupElement.POPUPS).toHaveLength(0);
    expect(overlayCounter.overlaysActive).toBe(overlays);

    setCurrentAccount(2);
    expect(getAccountSession().accountNumber).toBe(2);
    openPopup();
    await settlePopups();
    expect(document.querySelector('.popup.active')).not.toBeNull();
    expect(overlayCounter.overlaysActive).toBe(overlays + 1);
  });
});
