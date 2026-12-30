import noop from '@helpers/noop';
import createUpdatesManager, {newChannelMessageUpdate, newMessageUpdate, push} from '@/tests/helpers/updatesManager';
import outputPeer from '@/tests/helpers/outputPeer';
import {Message, Update, Updates} from '@layer';

function setup() {
  const {manager, saved} = createUpdatesManager();
  const getDifference = manager.getDifference = vi.fn();
  manager.updatesState.pts = 10;
  return {manager, saved, getDifference};
}

function setupPassedByDifference() {
  const setupResult = setup();
  const {manager} = setupResult;
  manager.updatesState.syncLoading = new Promise(noop);

  manager.processLocalUpdate({_: 'updatePts', pts: 12, pts_count: 1});

  manager.updatesState.syncLoading = null;
  manager.updatesState.pts = 20;
  return setupResult;
}

function readMessages(pts: number, ptsCount = 1): Update.updateReadMessagesContents {
  return {_: 'updateReadMessagesContents', messages: [pts], pts, pts_count: ptsCount, date: 2};
}

function savedPts(saved: Update[]) {
  return saved.map((update) => (update as Update.updateReadMessagesContents).pts);
}

function expectApplied(manager: any, saved: Update[], pts: number, appliedPts = [pts]) {
  expect(manager.updatesState.pts).toBe(pts);
  expect(savedPts(saved)).toEqual(appliedPts);
}

describe('a local update taken while the difference runs, which the difference then passes', () => {
  test('does not take the state back', () => {
    const {manager} = setupPassedByDifference();

    push(manager, readMessages(21));

    expect(manager.updatesState.pts).toBe(21);
    expect(manager.updatesState.pendingPtsUpdates).toEqual([]);
  });

  test('does not fill a gap that is still there', () => {
    const {manager, saved} = setupPassedByDifference();

    push(manager, readMessages(23));
    push(manager, readMessages(21));

    expectApplied(manager, saved, 21);
    expect(manager.updatesState.pendingPtsUpdates.map((update: Update.updateReadMessagesContents) => update.pts)).toEqual([23]);
  });
});

describe('the pending list, as before', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([true, false])('applies a channel read after the post included in its unread count (read arrived first: %s)', (readFirst) => {
    const {manager, saved} = setup();
    const channelId = 50 as ChatId;
    const state = manager.addChannelState(channelId, 10);
    const first = newChannelMessageUpdate(channelId, 11, 11);
    const second = newChannelMessageUpdate(channelId, 12, 12);
    const read: Update.updateReadChannelInbox = {_: 'updateReadChannelInbox', channel_id: channelId, max_id: 11, still_unread_count: 1, pts: 12};

    const updates = readFirst ? [read, second, first] : [second, read, first];
    updates.forEach((update) => push(manager, update));

    expect(saved).toEqual([first, second, read]);
    expect(state.pts).toBe(12);
    expect(state.syncPending).toBeNull();
  });

  test('applies an update of no count once the state reaches its pts', () => {
    const {manager, saved} = setup();

    push(manager, readMessages(12, 0));
    push(manager, readMessages(11));
    push(manager, readMessages(12));

    expect(manager.updatesState.pts).toBe(12);
    expect(saved.map((update) => [(update as Update.updateReadMessagesContents).pts, (update as Update.updateReadMessagesContents).pts_count])).toEqual([[11, 1], [12, 1], [12, 0]]);
  });

  test('applies an update of no count that a counted one has passed, and keeps the state where it is', () => {
    const {manager, saved} = setup();

    push(manager, readMessages(12, 0));
    push(manager, readMessages(13, 3));

    expect(manager.updatesState.pts).toBe(13);
    expect(saved.map((update) => [(update as Update.updateReadMessagesContents).pts, (update as Update.updateReadMessagesContents).pts_count])).toEqual([[13, 3], [12, 0]]);
    expect(manager.updatesState.pendingPtsUpdates).toEqual([]);
  });

  test('asks for no difference once the gap it waited for is passed', () => {
    const {manager, getDifference} = setup();

    push(manager, readMessages(12));
    manager.processLocalUpdate({_: 'updatePts', pts: 12, pts_count: 2});
    vi.advanceTimersByTime(1000);

    expect(manager.updatesState.pts).toBe(12);
    expect(manager.updatesState.pendingPtsUpdates).toEqual([]);
    expect(getDifference).not.toHaveBeenCalled();
  });
});

describe('an update come twice while it waits', () => {
  test('waits once, and does not stand in for the update before it', () => {
    const {manager, saved} = setup();
    [13, 13, 11].forEach((pts) => push(manager, readMessages(pts)));

    expectApplied(manager, saved, 11);

    push(manager, readMessages(12));
    expectApplied(manager, saved, 13, [11, 12, 13, 13]);
  });

  test('is told from another update that waits at the same pts', () => {
    const {manager, saved} = setup();
    push(manager, readMessages(12));
    push(manager, {...readMessages(12), messages: [99]});
    push(manager, readMessages(11));

    expect(manager.updatesState.pendingPtsUpdates).toHaveLength(0);
    expect(saved.map((update) => (update as Update.updateReadMessagesContents).messages)).toEqual([[11], [12], [99]]);
  });

  test('counts once the same message come as a short and as a full update', () => {
    const {manager, saved} = setup();
    manager.appPeersManager.getOutputPeer = outputPeer;
    const userId = 5 as UserId;
    const full = newMessageUpdate(userId, 50, 13);
    const {id, date, message} = full.message as Message.message;
    manager.processUpdateMessage({
      _: 'updateShortMessage', id, user_id: userId, message, pts: full.pts, pts_count: full.pts_count, date, pFlags: {}
    } as Updates.updateShortMessage);
    push(manager, full);
    push(manager, readMessages(11));

    expectApplied(manager, saved, 11);
  });

  test('counts each step of a different count that ends at the same pts', () => {
    const {manager, saved} = setup();
    push(manager, readMessages(14, 1));
    push(manager, readMessages(14, 3));
    push(manager, readMessages(11));

    expectApplied(manager, saved, 14, [11, 14, 14]);
  });

  test('is counted once among updates of other counts at the same pts', () => {
    const {manager, saved, getDifference} = setup();
    push(manager, readMessages(16, 2));
    push(manager, readMessages(16, 1));
    push(manager, readMessages(16, 2));
    push(manager, readMessages(11));

    expectApplied(manager, saved, 11);
    expect(manager.updatesState.pendingPtsUpdates).toHaveLength(3);
    expect(getDifference).not.toHaveBeenCalled();
  });
});
