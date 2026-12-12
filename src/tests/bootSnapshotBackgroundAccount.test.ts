import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';
import {seedBootSnapshots, storedBootSnapshots} from '@/tests/helpers/bootSnapshots';
import {sendFromAccount} from '@/tests/helpers/workerEvents';
import {installWebLocks, removeWebLocks, stubWebLocks} from '@/tests/helpers/webLocks';
import {getBootSnapshotEpoch, getBootSnapshotKey, isBootSnapshotEpoch, PREVIEW_REMOVAL_EVENTS} from '@lib/bootSnapshot/common';
import Modes from '@config/modes';
import {storeBootSnapshot} from '@lib/bootSnapshot/lock';

vi.mock('@lib/accounts/accountController', () => ({default: {get: async() => ({})}}));
vi.stubGlobal('fetch', () => new Promise(() => {}));

beforeEach(() => {
  Modes.snapshot = true;
});

afterEach(() => {
  localStorage.clear();
});

test('a message or a chat gone from an account the tab does not show takes that account\'s snapshot, though the tab hears nothing of it', async() => {
  const heard = vi.fn();
  for(const event of PREVIEW_REMOVAL_EVENTS) {
    rootScope.addEventListener(event, heard);
    seedBootSnapshots();
    const made = getBootSnapshotEpoch();
    await sendFromAccount(event, 2, [{}]);
    expect(storedBootSnapshots(), event).toEqual(['{}', null, '{}', '{}']);
    expect(isBootSnapshotEpoch(made), event).toBe(false);
  }

  expect(heard).not.toHaveBeenCalled();
  seedBootSnapshots();
  await sendFromAccount('dialog_unread', 2, [{}]);
  await sendFromAccount('dialog_migrate', 1, [{}]);
  expect(storedBootSnapshots()).toEqual(['{}', '{}', '{}', '{}']);
});

test('one gone from the tab\'s own account, before its list has a page: its snapshot goes, and the one on the screen', async() => {
  const recheck = vi.fn();
  Object.defineProperty(window, 'tgBootSnapshot', {configurable: true, value: {recheck}});
  const dispatch = vi.spyOn(rootScope, 'dispatchEventSingle').mockImplementation(() => {});
  try {
    for(const event of PREVIEW_REMOVAL_EVENTS) {
      seedBootSnapshots();
      recheck.mockClear();
      for(const accountNumber of [1, undefined]) {
        localStorage.setItem(getBootSnapshotKey(1), '{}');
        await sendFromAccount(event, accountNumber, [{}]);
        expect(storedBootSnapshots(), event).toEqual([null, '{}', '{}', '{}']);
      }

      expect(recheck, event).toHaveBeenCalledTimes(2);
    }
  } finally {
    dispatch.mockRestore();
    delete (window as any).tgBootSnapshot;
  }
});

test('a chat with only a draft, its draft cleared, goes from its list: its account\'s snapshot goes too', async() => {
  seedBootSnapshots();
  await sendFromAccount('dialog_draft', 2, [{peerId: 1, drop: false}]);
  expect(storedBootSnapshots()).toEqual(['{}', '{}', '{}', '{}']);
  await sendFromAccount('dialog_draft', 2, [{peerId: 1, drop: true}]);
  expect(storedBootSnapshots()).toEqual(['{}', null, '{}', '{}']);
});

test('the worker clearing an account\'s chats and messages (too long a gap to catch up on) takes its snapshot, shown or not', async() => {
  const dispatch = vi.spyOn(rootScope, 'dispatchEventSingle').mockImplementation(() => {});
  try {
    seedBootSnapshots();
    await sendFromAccount('state_cleared', 2);
    expect(storedBootSnapshots()).toEqual(['{}', null, '{}', '{}']);
    for(const accountNumber of [1, undefined]) {
      seedBootSnapshots();
      await sendFromAccount('state_cleared', accountNumber);
      expect(storedBootSnapshots(), String(accountNumber)).toEqual([null, '{}', '{}', '{}']);
    }
  } finally {
    dispatch.mockRestore();
  }
});

test('a sign-out ending or Clear cache takes every snapshot as its event comes, before any list has a page, and the one on the screen', async() => {
  const recheck = vi.fn();
  Object.defineProperty(window, 'tgBootSnapshot', {configurable: true, value: {recheck}});
  const dispatch = vi.spyOn(rootScope, 'dispatchEventSingle').mockImplementation(() => {});
  try {
    for(const [name, arg] of [['logging_out', {accountNumber: 3}], ['widget_storage_delete', {accountNumber: 3}]] as const) {
      seedBootSnapshots();
      recheck.mockClear();
      await sendFromAccount(name, 3, [arg]);
      expect(storedBootSnapshots(), name).toEqual([null, null, null, null]);
      expect(recheck, name).toHaveBeenCalled();
    }

    seedBootSnapshots();
    await sendFromAccount('widget_storage_delete', 3, [{accountNumber: 3, peerId: 5}]);
    expect(storedBootSnapshots()).toEqual(['{}', '{}', '{}', '{}']);
  } finally {
    dispatch.mockRestore();
    delete (window as any).tgBootSnapshot;
  }
});

test('with the snapshot off, what takes a snapshot away deletes one a tab with it on left; with none kept nothing is done, no lock taken', async() => {
  const dispatch = vi.spyOn(rootScope, 'dispatchEventSingle').mockImplementation(() => {});
  const request = vi.fn(() => Promise.resolve());
  const restoreLocks = stubWebLocks({request} as Partial<LockManager>);
  Modes.snapshot = false;
  try {
    for(const name of PREVIEW_REMOVAL_EVENTS) {
      seedBootSnapshots();
      await sendFromAccount(name, 2, [{}]);
      expect(storedBootSnapshots(), name).toEqual(['{}', null, '{}', '{}']);
    }

    for(const name of ['logging_out', 'widget_storage_delete']) {
      seedBootSnapshots();
      await sendFromAccount(name, 2, [{accountNumber: 2}]);
      expect(storedBootSnapshots(), name).toEqual([null, null, null, null]);
    }

    localStorage.clear();
    request.mockClear();
    for(const name of [...PREVIEW_REMOVAL_EVENTS, 'logging_out', 'widget_storage_delete']) {
      await sendFromAccount(name, 2, [{accountNumber: 2}]);
    }

    localStorage.setItem(getBootSnapshotKey(3), '{}');
    await sendFromAccount('dialog_drop', 2, [{}]);
    expect(request).not.toHaveBeenCalled();
    expect(storedBootSnapshots()).toEqual([null, null, '{}', null]);
  } finally {
    restoreLocks();
    dispatch.mockRestore();
  }
});

test('with the snapshot off, what takes a snapshot away stops a capture another tab has under way, none kept yet', async() => {
  const dispatch = vi.spyOn(rootScope, 'dispatchEventSingle').mockImplementation(() => {});
  installWebLocks();
  try {
    localStorage.setItem('account2', JSON.stringify({userId: '42'}));
    for(const [name, arg] of [['widget_storage_delete', {accountNumber: 2}], ['dialog_drop', {}], ['logging_out', {accountNumber: 2}]] as const) {
      const made = getBootSnapshotEpoch();
      Modes.snapshot = false;
      await sendFromAccount(name, 2, [arg]);
      Modes.snapshot = true;
      expect(await storeBootSnapshot(2, '42', '{}', made), name).toBe(false);
      expect(storedBootSnapshots(), name).toEqual([null, null, null, null]);
    }

    expect(await storeBootSnapshot(2, '42', '{}', getBootSnapshotEpoch())).toBe(true);
  } finally {
    removeWebLocks();
    dispatch.mockRestore();
  }
});

test('on the test servers no event touches the snapshots, nor takes a lock', async() => {
  const dispatch = vi.spyOn(rootScope, 'dispatchEventSingle').mockImplementation(() => {});
  const request = vi.fn(() => Promise.resolve());
  const restoreLocks = stubWebLocks({request} as Partial<LockManager>);
  Modes.snapshot = false;
  Modes.test = true;
  try {
    seedBootSnapshots();
    for(const name of [...PREVIEW_REMOVAL_EVENTS, 'logging_out', 'widget_storage_delete']) {
      await sendFromAccount(name, 2, [{accountNumber: 2}]);
    }

    expect(storedBootSnapshots()).toEqual(['{}', '{}', '{}', '{}']);
    expect(request).not.toHaveBeenCalled();
  } finally {
    Modes.test = false;
    restoreLocks();
    dispatch.mockRestore();
  }
});
