// * A suggested post's publishing time is sent to the server as it is picked, a date of the server's: the earliest the
// * picker offers is ten minutes ahead by the server's clock, and the picker keeps that minimum by it while it is open,
// * not by this device's - one that is behind would let a time the server has already passed through, and the post
// * would go out at once.

import {render} from 'solid-js/web';
import type * as PublishTimeFieldModule from '@components/chat/suggestPostPopup/publishTimeField';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {oneHourInSeconds as HOUR} from '@lib/constants';

const mocks = vi.hoisted(() => ({showDatePickerPopup: vi.fn()}));
vi.mock('@components/popups/datePicker', () => ({default: mocks.showDatePickerPopup}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let PublishTimeField: typeof PublishTimeFieldModule.default;
beforeAll(async() => {
  stubBrowserGlobals();
  ({default: PublishTimeField} = await import('@components/chat/suggestPostPopup/publishTimeField'));
}, 60_000);

afterEach(() => {
  restoreDeviceClock();
  document.body.replaceChildren();
});

/** What the field hands the date picker as it is clicked */
function openPicker() {
  const container = document.createElement('div');
  document.body.append(container);
  const dispose = render(() => <PublishTimeField value={undefined} onChange={() => {}} noTimeLangKey="SuggestedPosts.PublishingTime.Label" />, container);
  (container.firstElementChild as HTMLElement).click();
  dispose();
  return mocks.showDatePickerPopup.mock.lastCall[0];
}

test('the earliest time offered is ten minutes ahead by the server\'s clock, with the device\'s an hour behind', () => {
  skewDeviceClock(-HOUR);
  const {minTimeDate, now} = openPicker();
  expect(minTimeDate.getTime() / 1000).toBe(SERVER_NOW + 10 * 60);
  // * and the picker keeps it, while it is open, by the server's clock
  expect(now?.()).toBe(SERVER_NOW * 1000);
});

// * ten minutes from 12:00:00.5 are past 12:10: the earliest whole minute is 12:11
test('the earliest time offered is ten minutes ahead to the millisecond', () => {
  skewDeviceClock(-HOUR);
  vi.setSystemTime((SERVER_NOW - HOUR) * 1000 + 500);
  expect(openPicker().minTimeDate.getTime() / 1000).toBe(SERVER_NOW + 11 * 60);
});

// * a minute picked is over as it begins: the picker's clock is not a second behind the server's
test('the picker keeps the server\'s clock to the millisecond', () => {
  skewDeviceClock(-HOUR);
  vi.setSystemTime((SERVER_NOW - HOUR) * 1000 + 500);
  expect(openPicker().now?.()).toBe(SERVER_NOW * 1000 + 500);
});

// * the picker gives a time back as the hours and minutes on its day, and where the clocks go back an hour those come
// * twice: it gives back the first. In New York, which went from 2:00 back to 1:00 on November 1, 2026 (6:00 UTC), the
// * earliest time offered is a whole minute ten minutes ahead by the server's clock - and, from the second 1:00 on, 2:00
// * (7:00 UTC): the first the picker can give back
test.each([
  ['the first 1:40, the device\'s an hour behind', Date.UTC(2026, 10, 1, 5, 40), -HOUR, Date.UTC(2026, 10, 1, 5, 50)],
  ['the first 1:49:30, the device\'s an hour behind', Date.UTC(2026, 10, 1, 5, 49, 30), -HOUR, Date.UTC(2026, 10, 1, 7)],
  ['the first 1:55, the device\'s an hour behind', Date.UTC(2026, 10, 1, 5, 55), -HOUR, Date.UTC(2026, 10, 1, 7)],
  ['the second 1:15, the device\'s an hour ahead', Date.UTC(2026, 10, 1, 6, 15), HOUR, Date.UTC(2026, 10, 1, 7)]
])('the earliest time offered where the clocks go back, at %s', (_, serverNow, skew, earliest) => {
  const tz = process.env.TZ;
  process.env.TZ = 'America/New_York';
  try {
    skewDeviceClock(skew, serverNow / 1000);
    expect(openPicker().minTimeDate.getTime()).toBe(earliest);
  } finally {
    if(tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});
