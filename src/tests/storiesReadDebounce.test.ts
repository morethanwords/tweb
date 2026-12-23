import createReadDebounce from '@components/stories/readDebounce';

describe('marking stories as read', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the first story at once', () => {
    const read = vi.fn();
    createReadDebounce(read)(5);
    expect(read).toHaveBeenCalledWith(5);
  });

  it('reads the highest story at the end of the window after going back to an earlier one', () => {
    const read = vi.fn();
    const readDebounced = createReadDebounce(read);
    readDebounced(5);
    readDebounced(6);
    readDebounced(5);
    vi.advanceTimersByTime(5e3);
    expect(read.mock.calls.map(([maxId]) => maxId)).toEqual([5, 6]);
  });

  it('hands the highest one on when the viewer closes inside the window', () => {
    const readDebounced = createReadDebounce(vi.fn());
    readDebounced(5);
    readDebounced(6);
    readDebounced(5);
    expect(readDebounced.getMaxId()).toBe(6);
  });
});
