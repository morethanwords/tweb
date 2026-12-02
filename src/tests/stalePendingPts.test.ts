import noop from '@helpers/noop';
import createUpdatesManager, {newMessageUpdate, push} from '@/tests/helpers/updatesManager';
import outputPeer from '@/tests/helpers/outputPeer';
import {Message, Update, Updates} from '@layer';

// An update that comes ahead of the state waits in the pending list for the ones before it. A local one (the pts of
// a chat the user has just read, of messages just deleted) is taken while a difference is running too, and waits
// there; the difference then moves the state past it. Applied later as if it still filled a gap, it took the state
// back to its own pts — the next update looked like a gap and the whole stretch was asked for again — and, counted
// as a step the state still had to make, could take a real gap for filled.

function setup() {
  const {manager, saved} = createUpdatesManager();
  const getDifference = manager.getDifference = vi.fn();
  manager.updatesState.pts = 10;
  return {manager, saved, getDifference};
}

/** the state at 10 takes a local update of pts 12 while its difference runs, which ends at 20 */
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

/** the state is at `pts`, and the updates applied were of these pts, in order */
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

    // * 23 waits for 21 and 22, and 21 comes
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

    // * a read marker at 12 waits for 11 and 12; one counted update of three steps takes the state to 13 past it: the
    // * marker still has its effect, as one coming now with no count would (tdesktop's PtsWaiter skips counted ones only)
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

// * An update the server sent twice waited twice in the pending list, and the copy was counted as one more step: at
// * 10, with 13 come twice and then 11, the state took 11, 13 and 13 again for a run from 10 to 13 - 12 never came,
// * and nothing asked for it
describe('an update come twice while it waits', () => {
  test('waits once, and does not stand in for the update before it', () => {
    const {manager, saved} = setup();
    [13, 13, 11].forEach((pts) => push(manager, readMessages(pts)));

    expectApplied(manager, saved, 11);

    push(manager, readMessages(12));
    // * the copy is applied too, as any update come twice
    expectApplied(manager, saved, 13, [11, 12, 13, 13]);
  });

  test('is told from another update that waits at the same pts', () => {
    const {manager, saved} = setup();
    // * two reads of a count at 12, of different messages: one is not a copy of the other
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
    // * one queued on a state not its own (a channel's reaction on the account's) beside a deletion of three
    push(manager, readMessages(14, 1));
    push(manager, readMessages(14, 3));
    push(manager, readMessages(11));

    expectApplied(manager, saved, 14, [11, 14, 14]);
  });

  test('is counted once among updates of other counts at the same pts', () => {
    const {manager, saved, getDifference} = setup();
    // * a deletion of two, another update of one at the same pts (a channel's reaction queued on the account's), and
    // * the deletion again: 12 to 14 are still to come
    push(manager, readMessages(16, 2));
    push(manager, readMessages(16, 1));
    push(manager, readMessages(16, 2));
    push(manager, readMessages(11));

    expectApplied(manager, saved, 11);
    expect(manager.updatesState.pendingPtsUpdates).toHaveLength(3);
    expect(getDifference).not.toHaveBeenCalled();
  });
});
