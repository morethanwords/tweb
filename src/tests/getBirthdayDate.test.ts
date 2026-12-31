import getBirthdayDate from '@helpers/date/getBirthdayDate';

describe('getBirthdayDate', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('keeps February 29 without a year in a year that is not a leap one', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 5, 15));

    const date = getBirthdayDate({_: 'birthday', day: 29, month: 2});

    expect(date.getMonth()).toBe(1);
    expect(date.getDate()).toBe(29);
  });

  test('keeps the year of a full date', () => {
    const date = getBirthdayDate({_: 'birthday', day: 29, month: 2, year: 1996});

    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([1996, 1, 29]);
  });
});
