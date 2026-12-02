// * A gift's dates are the server's: an offer to buy it can be answered until the server's clock reaches its end,
// * whatever this device's clock says (a gift received in a message is dated by the server's clock too:
// * starGiftUniqueMessage.test.ts).

import '@helpers/peerIdPolyfill';
import type {MessageAction} from '@layer';
import type * as StarGiftOffer from '@components/chat/bubbles/starGiftOffer';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {oneHourInSeconds as HOUR} from '@lib/constants';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));


let showStarGiftOfferButtons: typeof StarGiftOffer.showStarGiftOfferButtons;
beforeAll(async() => {
  stubBrowserGlobals();
  ({showStarGiftOfferButtons} = await import('@components/chat/bubbles/starGiftOffer'));
}, 60_000);

afterEach(restoreDeviceClock);

const offer = (expires_at: number) => ({
  _: 'messageActionStarGiftPurchaseOffer',
  pFlags: {},
  expires_at
} as MessageAction.messageActionStarGiftPurchaseOffer);

describe('an offer to buy a gift', () => {
  test('can be answered until the server\'s clock reaches its end, with the device\'s an hour ahead', () => {
    skewDeviceClock(HOUR);
    expect(showStarGiftOfferButtons(offer(SERVER_NOW + HOUR / 2))).toBe(true);
  });

  test('cannot once the server\'s clock is past it, with the device\'s an hour behind', () => {
    skewDeviceClock(-HOUR);
    expect(showStarGiftOfferButtons(offer(SERVER_NOW - HOUR / 2))).toBe(false);
  });
});
