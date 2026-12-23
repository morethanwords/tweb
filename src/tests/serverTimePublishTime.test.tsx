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
  expect(now?.()).toBe(SERVER_NOW * 1000);
});

test('the earliest time offered is ten minutes ahead to the millisecond', () => {
  skewDeviceClock(-HOUR);
  vi.setSystemTime((SERVER_NOW - HOUR) * 1000 + 500);
  expect(openPicker().minTimeDate.getTime() / 1000).toBe(SERVER_NOW + 11 * 60);
});

test('the picker keeps the server\'s clock to the millisecond', () => {
  skewDeviceClock(-HOUR);
  vi.setSystemTime((SERVER_NOW - HOUR) * 1000 + 500);
  expect(openPicker().now?.()).toBe(SERVER_NOW * 1000 + 500);
});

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
