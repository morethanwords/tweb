// * A requested reset of the two-step verification password is due on a date of the server's: until the server's
// * clock reaches it the screen says how long is left, and only then offers the reset, whatever this device's clock
// * says.

import '@/tests/mocks/langPackKeys';
import type {AccountPassword} from '@layer';
import type * as ForgotPassword from '@components/sidebarLeft/tabs/2fa/forgotPasswordLink';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {oneHourInSeconds as HOUR} from '@lib/constants';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));


let ForgotPasswordLink: typeof ForgotPassword.ForgotPasswordLink;
beforeAll(async() => {
  stubBrowserGlobals();
  ({ForgotPasswordLink} = await import('@components/sidebarLeft/tabs/2fa/forgotPasswordLink'));
}, 60_000);

afterEach(restoreDeviceClock);

function shownText(pending_reset_date: number) {
  const link = new ForgotPasswordLink({
    state: {_: 'account.password', pFlags: {has_password: true}, pending_reset_date} as AccountPassword,
    managers: {} as any,
    tab: {} as any,
    allowReset: true,
    forEmail: false
  });
  return (link.container.firstElementChild as HTMLElement).dataset.key;
}

describe('a requested password reset', () => {
  test('is pending while the server\'s clock has not reached its date, with the device\'s an hour ahead', () => {
    skewDeviceClock(HOUR);
    expect(shownText(SERVER_NOW + HOUR / 2)).toBe('ResetPassword.RequestPending');
  });

  test('is offered once the server\'s clock is past its date, with the device\'s an hour behind', () => {
    skewDeviceClock(-HOUR);
    expect(shownText(SERVER_NOW - HOUR / 2)).toBe('ResetPassword.Action');
  });
});
