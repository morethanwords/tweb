// A tab opened with nobody signed in removes the browser's push subscription in the background. Waiting for the
// service worker takes a while, and a sign-in that finishes meanwhile registers that very subscription: it must stay.

vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@lib/accounts/accountController', () => ({default: {}}));
vi.mock('@components/appNavigationController', () => ({default: {}}));

import {WebPushApiManager} from '@lib/webPushApiManager';

function setup() {
  const unsubscribe = vi.fn(() => Promise.resolve(true));
  const subscription = {unsubscribe};
  let release: (reg: any) => void;
  const ready = new Promise((resolve) => release = resolve);
  Object.defineProperty(navigator, 'serviceWorker', {configurable: true, value: {ready}});
  const manager = new WebPushApiManager();
  manager.isAvailable = true;
  const done = (shouldRemove?: () => any) => {
    const promise = manager.unsubscribe(shouldRemove);
    release({pushManager: {getSubscription: () => Promise.resolve(subscription)}});
    return promise;
  };
  return {done, unsubscribe};
}

describe('removing the push subscription when signed out', () => {
  test('is removed while nobody has signed in', async() => {
    const {done, unsubscribe} = setup();
    await done(() => true);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  test('stays when a sign-in finished while the service worker was awaited', async() => {
    let signedIn = false;
    const {done, unsubscribe} = setup();
    const promise = done(async() => !signedIn);
    signedIn = true;
    await promise;
    expect(unsubscribe).not.toHaveBeenCalled();
  });
});
