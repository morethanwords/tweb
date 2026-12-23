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

    expect(() => manager.subscribeToChannelUpdates(chatId)).not.toThrow();
    expect(() => vi.advanceTimersByTime(9000)).not.toThrow();

    expect(getChannelDifference).not.toHaveBeenCalled();
    manager.unsubscribeFromChannelUpdates(chatId);
  });

  test('starts once the pts is known', () => {
    const {manager, getChannelDifference} = setup();

    manager.subscribeToChannelUpdates(chatId);
    manager.addChannelState(chatId, 100);
    vi.advanceTimersByTime(3000);

    expect(getChannelDifference).toHaveBeenCalledWith(chatId);
    manager.unsubscribeFromChannelUpdates(chatId);
  });
});
