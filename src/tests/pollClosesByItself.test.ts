import {AppPollsManager} from '@appManagers/appPollsManager';
import type {Poll} from '@layer';

const NOW = 1_800_000_000;
const HOUR = 3600;
const DAY = 24 * HOUR;

function setup() {
  const manager = new AppPollsManager() as any;
  Object.assign(manager, {
    timeManager: {getServerTimeOffset: () => 0},
    refetchResultsForPoll: vi.fn()
  });
  const save = (closeDate: number) => manager.checkRefetchPollTimeout({_: 'poll', id: '1', close_date: closeDate, pFlags: {}} as any as Poll);
  return {save, asked: manager.refetchResultsForPoll as ReturnType<typeof vi.fn>, clear: () => manager.clear()};
}

beforeEach(() => {
  vi.useFakeTimers({now: NOW * 1000});
  vi.stubGlobal('self', globalThis);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the results of a poll with a closing time', () => {
  test.each([
    ['ten minutes', 600],
    ['three hours', 3 * HOUR],
    ['two and a half days', 2.5 * DAY]
  ])('are asked for once it closes, in %s, and not before', (_name, left) => {
    const {save, asked, clear} = setup();
    save(NOW + left);
    vi.advanceTimersByTime(left * 1000);
    expect(asked).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(asked).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(3 * DAY * 1000);
    expect(asked).toHaveBeenCalledTimes(1);
    clear();
  });

  // * more than setTimeout can count
  test('are not asked for at once when it closes in forty days', () => {
    const {save, asked, clear} = setup();
    save(NOW + 40 * DAY);
    vi.advanceTimersByTime(HOUR * 1000);
    expect(asked).not.toHaveBeenCalled();
    clear();
  });

  test('are asked for by the new time once it was moved', () => {
    const {save, asked, clear} = setup();
    save(NOW + 3 * DAY);
    save(NOW + 2 * HOUR);
    vi.advanceTimersByTime((2 * HOUR + 1) * 1000);
    expect(asked).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(4 * DAY * 1000);
    expect(asked).toHaveBeenCalledTimes(1);
    clear();
  });
});
