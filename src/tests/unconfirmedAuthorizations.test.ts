import type {UnconfirmedAuthorization as Notice} from '@appManagers/appAccountManager';
import deferred from '@/tests/helpers/deferred';

const phone: Notice = {hash: '730000000000000001', date: 1_700_000_000, device: 'iPhone', location: 'Paris'};
const laptop: Notice = {hash: 42, date: 1_700_000_060, device: 'MacBook', location: 'Berlin'};

type Step = 'subscribe' | 'switch account' | {snapshot: Notice[]} | Notice[];

async function checkFeed(...steps: Step[]) {
  vi.resetModules();
  const {createMemo, createRoot} = await import('solid-js');
  const {default: rootScope} = await import('@lib/rootScope');
  const {default: useNotices} = await import('@stores/unconfirmedAuthorizations');

  function installManager() {
    const pending = deferred<Notice[]>();
    const appAccountManager = {getUnconfirmedAuthorizations: () => pending.promise};
    const read = vi.spyOn(appAccountManager, 'getUnconfirmedAuthorizations');
    rootScope.managers = {appAccountManager} as typeof rootScope.managers;
    return {read, pending};
  }

  let {read, pending} = installManager();
  const subscribers: (() => Notice[])[] = [];
  let expected: Notice[] | undefined;
  for(const step of steps) {
    if(step === 'subscribe') {
      read.mockClear();
      subscribers.push(createRoot((dispose) => {
        onTestFinished(dispose);
        const notices = useNotices();
        return createMemo(() => notices().slice());
      }));
      if(subscribers.length > 1) expect(read).not.toHaveBeenCalled();
    } else if(step === 'switch account') {
      ({read, pending} = installManager());
      expected = undefined;
      rootScope.dispatchEventSingle('account_switched', {from: 1, to: 2});
      expect(read).toHaveBeenCalled();
    } else if(Array.isArray(step)) {
      expected = step;
      rootScope.dispatchEventSingle('unconfirmed_authorizations_update', structuredClone(step));
    } else {
      expected ??= step.snapshot;
      pending.resolve(structuredClone(step.snapshot));
      await pending.promise;
    }

    for(const current of subscribers) expect(current()).toEqual(expected ?? []);
  }
}

test('shares the initial read and follows changes to the first login and count', () => {
  return checkFeed('subscribe', 'subscribe', {snapshot: [phone]}, 'subscribe', [laptop, phone], [phone], []);
});

test('a late empty snapshot cannot hide a new login', () => {
  return checkFeed('subscribe', [phone], 'subscribe', {snapshot: []}, 'subscribe', []);
});

test('a dismissal before the first snapshot prevents the old notice from returning', () => {
  return checkFeed('subscribe', [], 'subscribe', {snapshot: [phone]}, 'subscribe', [laptop]);
});

test('keeps the latest device details through several updates during the first read', () => {
  const updated = {...laptop, device: 'MacBook, macOS'};
  return checkFeed('subscribe', [laptop, phone], 'subscribe', [laptop], [updated], {snapshot: [phone]}, []);
});

test('clears the previous account at once and shares the new snapshot', () => {
  return checkFeed('subscribe', {snapshot: [phone]}, 'switch account', 'subscribe', {snapshot: [laptop]}, []);
});
