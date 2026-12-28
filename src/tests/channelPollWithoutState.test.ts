import createUpdatesManager from '@/tests/helpers/updatesManager';

const chatId = 50 as ChatId;

function setup() {
  const {manager} = createUpdatesManager();
  const getChannelDifference = manager.getChannelDifference = vi.fn();

  return {manager, getChannelDifference};
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('polling a chat whose pts the client does not know', () => {
  test('asks for nothing and throws nothing', () => {
    const {manager, getChannelDifference} = setup();

    expect(() => manager.subscribeToChannelUpdates(chatId, 1)).not.toThrow();
    expect(() => vi.advanceTimersByTime(9000)).not.toThrow();

    expect(getChannelDifference).not.toHaveBeenCalled();
    manager.unsubscribeFromChannelUpdates(chatId, 1);
  });

  test('starts once the pts is known', () => {
    const {manager, getChannelDifference} = setup();

    manager.subscribeToChannelUpdates(chatId, 1);
    manager.addChannelState(chatId, 100);
    vi.advanceTimersByTime(3000);

    expect(getChannelDifference).toHaveBeenCalledWith(chatId);
    manager.unsubscribeFromChannelUpdates(chatId, 1);
  });
});

describe('a chat open in several tabs', () => {
  const polledIn = (manager: ReturnType<typeof setup>['manager'], getChannelDifference: ReturnType<typeof vi.fn>) => {
    manager.addChannelState(chatId, 100);
    getChannelDifference.mockClear();
    vi.advanceTimersByTime(9000);
    return getChannelDifference.mock.calls.length > 0;
  };

  test('is polled no more once the only tab with it is gone without closing it', () => {
    const {manager, getChannelDifference} = setup();
    manager.subscribeToChannelUpdates(chatId, 1);
    manager.subscribeToChannelUpdates(chatId, 1);
    expect(polledIn(manager, getChannelDifference)).toBe(true);

    manager.unsubscribeTab(1);
    expect(polledIn(manager, getChannelDifference)).toBe(false);
  });

  test('stays polled for the tab that is left, until it closes the chat', () => {
    const {manager, getChannelDifference} = setup();
    manager.subscribeToChannelUpdates(chatId, 1);
    manager.subscribeToChannelUpdates(chatId, 2);

    manager.unsubscribeTab(1);
    expect(polledIn(manager, getChannelDifference)).toBe(true);

    manager.unsubscribeFromChannelUpdates(chatId, 2);
    expect(polledIn(manager, getChannelDifference)).toBe(false);
  });
});
