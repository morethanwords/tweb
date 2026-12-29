import {statsFormatDayHourFull} from '@lib/tchart/format';

describe('the hours of a chart by hours', () => {
  const getLabelTime = (value: number) => {
    const date = new Date(value);
    return `${date.getHours()}:${date.getMinutes()}`;
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  test.each([
    ['Europe/Berlin', '2026-07-01T10:00:00Z'],
    ['Europe/Berlin', '2026-01-10T10:00:00Z'],
    ['America/New_York', '2026-07-01T10:00:00Z'],
    ['Europe/London', '2026-01-10T10:00:00Z']
  ])('are the hours the server counted: %s at %s', (zone, now) => {
    vi.stubEnv('TZ', zone);
    vi.setSystemTime(new Date(now));
    expect([0, 12, 23].map((hour) => statsFormatDayHourFull(hour, {getLabelTime} as any))).toEqual(['0:0', '12:0', '23:0']);
  });
});
