import createUpdatesManager from '@/tests/helpers/updatesManager';
import {UpdatesDifference, UpdatesState} from '@layer';

const state: UpdatesState = {_: 'updates.state', pts: 10, qts: 0, date: 100, seq: 3, unread_count: 0};
const empty: UpdatesDifference.updatesDifferenceEmpty = {_: 'updates.differenceEmpty', date: 101, seq: 3};
const refused = {type: 'INPUT_REQUEST_INVALID', code: 400};
const signedOut = {type: 'AUTH_KEY_UNREGISTERED', code: 401};

function setup(answers: Record<string, any[]>, savedState?: Partial<UpdatesState>) {
  const {manager, saved} = createUpdatesManager();
  const asked: {method: string, params: any}[] = [];
  const invokeApi = vi.fn((method: string, params: any) => {
    asked.push({method, params});
    const answer = answers[method].shift();
    return answer?.code ? Promise.reject(answer) : Promise.resolve(answer);
  });
  const dispatchEvent = vi.fn();
  Object.assign(manager, {
    apiManager: {invokeApi, setUpdatesProcessor: vi.fn()},
    appStateManager: {getState: () => Promise.resolve({updates: savedState}), pushToState: vi.fn()},
    rootScope: {dispatchEvent}
  });

  return {manager, saved, asked, dispatchEvent};
}

async function expectAskedAgainLaterEachTime(asked: unknown[]) {
  await vi.advanceTimersByTimeAsync(1000);
  expect(asked).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1999);
  expect(asked).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(asked).toHaveLength(3);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the state at the first start', () => {
  test('refused, is asked for again until it comes', async() => {
    const {manager, asked} = setup({'updates.getState': [refused, refused, state]});
    const synced = vi.fn();
    manager.whenInitialSynced().then(synced);

    manager.attach();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(1);
    expect(manager.updatesState.syncLoading).toBeTruthy();

    await expectAskedAgainLaterEachTime(asked);

    expect(manager.updatesState.syncLoading).toBe(null);
    expect(manager.updatesState.pts).toBe(10);
    expect(manager.isInitialSync()).toBe(false);
    expect(synced).toHaveBeenCalled();
  });

  test('refused for a signed out account, is not asked for again', async() => {
    const {manager, asked} = setup({'updates.getState': [signedOut]});

    manager.attach();
    await vi.advanceTimersByTimeAsync(120e3);

    expect(asked).toHaveLength(1);
    expect(manager.updatesState.syncLoading).toBe(null);
  });
});

describe('a difference', () => {
  test('for a pts the server does not take, goes on from the server\'s state', async() => {
    const {manager, asked} = setup({
      'updates.getDifference': [{type: 'PERSISTENT_TIMESTAMP_INVALID', code: 400}],
      'updates.getState': [{...state, pts: 5}]
    });
    manager.onDifferenceTooLong = vi.fn();
    manager.timeManager = {getServerTime: () => 100};

    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(120e3);

    expect(asked.map(({method}) => method)).toEqual(['updates.getDifference', 'updates.getState']);
    expect(manager.updatesState.pts).toBe(5);
    expect(manager.onDifferenceTooLong).toHaveBeenCalledTimes(1);
  });

  test('refused, is asked for again, later each time, and the account is caught up once it comes', async() => {
    const {manager, asked, dispatchEvent} = setup({'updates.getDifference': [refused, refused, empty]});

    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveLength(1);
    expect(manager.updatesState.syncLoading).toBe(null);
    expect(dispatchEvent).not.toHaveBeenCalledWith('state_synchronized');

    await expectAskedAgainLaterEachTime(asked);

    expect(dispatchEvent).toHaveBeenLastCalledWith('state_synchronized');
    expect(manager.updatesState.date).toBe(101);
    await vi.advanceTimersByTimeAsync(120e3);
    expect(asked).toHaveLength(3);
  });

  test('refused with a flood wait, is asked for again when it is over', async() => {
    const {manager, asked} = setup({'updates.getDifference': [{type: 'FLOOD_WAIT_120', code: 420}, empty]});

    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(119e3);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1e3);
    expect(asked).toHaveLength(2);
  });

  test('the first after the start, refused, is asked for again as the first: with its limit, and still the start\'s', async() => {
    const {manager, asked} = setup({'updates.getDifference': [refused, empty]}, {pts: 10, date: 100, seq: 3});
    const synced = vi.fn();
    manager.whenInitialSynced().then(synced);

    manager.attach();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked[0].params.pts_total_limit).toBe(1200);
    expect(manager.isInitialSync()).toBe(true);
    expect(synced).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    expect(asked).toHaveLength(2);
    expect(asked[1].params.pts_total_limit).toBe(1200);
    expect(manager.isInitialSync()).toBe(false);
    expect(synced).toHaveBeenCalled();
  });

  test('refused, then refused again meanwhile, is asked for again as the latest refusal says', async() => {
    const {manager, asked} = setup({'updates.getDifference': [refused, {type: 'FLOOD_WAIT_120', code: 420}, signedOut, empty]});

    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(500);
    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(119e3);
    expect(asked).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1e3);
    expect(asked).toHaveLength(3);

    await vi.advanceTimersByTimeAsync(120e3);
    expect(asked).toHaveLength(3);
  });

  test('refused, then caught up by another meanwhile, is not asked for again', async() => {
    const {manager, asked} = setup({'updates.getDifference': [refused, empty]});

    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(0);
    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(120e3);

    expect(asked).toHaveLength(2);
  });

  test('that came starts the next refusal\'s wait from the first', async() => {
    const {manager, asked} = setup({'updates.getDifference': [refused, empty, refused, empty]});

    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(1000);
    expect(asked).toHaveLength(2);

    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(1000);
    expect(asked).toHaveLength(4);
  });

  test('refused for a signed out account, is not asked for again', async() => {
    const {manager, asked} = setup({'updates.getDifference': [signedOut]});

    manager.forceGetDifference();
    await vi.advanceTimersByTimeAsync(120e3);

    expect(asked).toHaveLength(1);
  });
});
