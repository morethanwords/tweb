import OpeningHours from '@helpers/openingHours';
import type {BusinessWeeklyOpen} from '@layer';

const HOUR = 60;
const DAY = 24 * HOUR;
const FRIDAY = 4 * DAY;

describe('a business open round the clock on Fridays, seen from seven hours ahead of it', () => {
  const weeklyOpen: BusinessWeeklyOpen[] = [{_: 'businessWeeklyOpen', start_minute: FRIDAY, end_minute: FRIDAY + DAY}];

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    ['open on Saturday at 5:00, its Friday 22:00', new Date(2026, 11, 26, 5), true, 4],
    ['closed on Saturday at 8:00, its Saturday 1:00', new Date(2026, 11, 26, 8), false, 5],
    ['closed on Friday at 5:00, its Thursday 22:00', new Date(2026, 11, 25, 5), false, 3],
    ['closed on Monday at 5:00, its Sunday 22:00', new Date(2026, 11, 21, 5), false, 6]
  ])('is %s', (_, now, openNow, nowWeekday) => {
    vi.useFakeTimers({now});
    expect(OpeningHours.isOpenNow(weeklyOpen, 7 * HOUR)).toMatchObject({openNow, nowWeekday});
  });
});
