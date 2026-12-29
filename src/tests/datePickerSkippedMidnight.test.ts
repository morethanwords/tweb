// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/langPackKeys';
import type showDatePickerPopupType from '@components/popups/datePicker';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import restoreTimeZone from '@/tests/helpers/timeZone';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let showDatePickerPopup: typeof showDatePickerPopupType;
restoreTimeZone();

beforeAll(async() => {
  stubBrowserGlobals();
  ({default: showDatePickerPopup} = await import('@components/popups/datePicker'));
}, 60_000);

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

// * Egypt puts the clocks forward at midnight: some of its days, one of them the first of a month (August 2014), start at 1:00
describe('the calendar in Cairo', () => {
  async function open(now: Date) {
    vi.useFakeTimers({now, toFake: ['Date']});
    showDatePickerPopup({initDate: new Date(), onPick: () => {}});
    await vi.waitFor(() => expect(document.querySelector('.date-picker-month-label')).not.toBeNull());
    await Promise.resolve();
    return [...document.querySelectorAll('.date-picker-month-label')].map((label) => label.textContent);
  }

  test('opens at the current month', async() => {
    process.env.TZ = 'Africa/Cairo';
    expect(await open(new Date(2026, 11, 27, 12))).toContain('December 2026');
  });

  test('lets today be picked after the clocks have gone forward this month', async() => {
    process.env.TZ = 'Africa/Cairo';
    expect(await open(new Date(2026, 3, 28, 12))).toContain('April 2026');
    const month = [...document.querySelectorAll('.date-picker-month-label')].find((label) => label.textContent === 'April 2026')!.parentElement!;
    const day = (number: string) => [...month.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent === number)!;
    expect([day('28').disabled, day('29').disabled]).toEqual([false, true]);
  });
});
