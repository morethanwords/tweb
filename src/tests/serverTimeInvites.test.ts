// * An invite link's expiry is a date of the server's: whether the link still works is up to the server's clock, not
// * to this device's, which may be off by minutes or hours.

import type {ChatInvite} from '@components/sidebarRight/tabs/chatInviteLinkShared';
import type * as InviteLinks from '@components/sidebarRight/tabs/chatInviteLinkShared';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {oneHourInSeconds as HOUR} from '@lib/constants';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let isActiveInvite: typeof InviteLinks.isActiveInvite;
beforeAll(async() => {
  stubBrowserGlobals();
  ({isActiveInvite} = await import('@components/sidebarRight/tabs/chatInviteLinkShared'));
}, 60_000);


const invite = (expire_date: number): ChatInvite => ({
  _: 'chatInviteExported',
  pFlags: {},
  link: 'https://t.me/+abc',
  admin_id: 1,
  date: SERVER_NOW - HOUR,
  expire_date
});

afterEach(restoreDeviceClock);

describe('an invite link with an expiry', () => {
  test('still works while the server\'s clock has not reached it, with the device\'s an hour ahead', () => {
    skewDeviceClock(HOUR);
    expect(isActiveInvite(invite(SERVER_NOW + HOUR / 2))).toBe(true);
  });

  test('has expired once the server\'s clock is past it, with the device\'s an hour behind', () => {
    skewDeviceClock(-HOUR);
    expect(isActiveInvite(invite(SERVER_NOW - HOUR / 2))).toBe(false);
  });
});
