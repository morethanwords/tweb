/*
 * The service worker streams through the MTProto worker its port went to, and the site may run more than one MTProto
 * worker. That worker holds a lock for the port while it has it: the service worker learns by it that the worker has
 * gone, and hands a tab of another one a new port. A newer port takes the place of the one before, lock and all.
 */
import {afterEach, expect, test, vi} from 'vitest';
import appManagersManager from '@appManagers/appManagersManager';
import pause from '@helpers/schedulers/pause';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';

afterEach(() => {
  vi.unstubAllGlobals();
  removeWebLocks();
});

test('the MTProto worker holds a lock for the service worker\'s port while it has it', async() => {
  installWebLocks();
  const heldLocks = async() => (await navigator.locks.query()).held.map(({name}) => name);
  // * out of a page, as the worker is
  vi.stubGlobal('window', undefined);

  const first = new MessageChannel(), next = new MessageChannel();
  appManagersManager.onServiceWorkerPort({ports: [first.port2]} as any as MessageEvent);
  await pause(0);
  const [firstLock] = await heldLocks();
  expect(await heldLocks(), 'a lock for the port').toHaveLength(1);

  // * the service worker handed it a newer one
  appManagersManager.onServiceWorkerPort({ports: [next.port2]} as any as MessageEvent);
  await pause(0);
  expect(await heldLocks(), 'a lock for the newer port').toHaveLength(1);
  expect(await heldLocks(), 'the first one let go of').not.toContain(firstLock);

  first.port1.close();
  next.port1.close();
});

test('the MTProto worker sends nothing more through a port the service worker let go of, and takes a newer one', async() => {
  installWebLocks();
  vi.stubGlobal('window', undefined);
  const first = new MessageChannel(), next = new MessageChannel();
  appManagersManager.onServiceWorkerPort({ports: [first.port2]} as any as MessageEvent);
  appManagersManager.isServiceWorkerOnline = true;
  expect(appManagersManager.getServiceMessagePort() !== undefined, 'saves to disk go through the service worker').toBe(true);

  // * as the service worker tells it, letting go of its end: the port was taken for another worker
  first.port1.postMessage({type: 'close', payload: undefined, id: 0});
  // * (a port is compared, not printed: it does not print)
  await pause(0);
  expect(appManagersManager.getServiceWorkerPort() === undefined, 'no port of the service worker').toBe(true);
  expect(appManagersManager.getServiceMessagePort() === undefined, 'saves to disk are made another way').toBe(true);

  appManagersManager.onServiceWorkerPort({ports: [next.port2]} as any as MessageEvent);
  expect(appManagersManager.getServiceWorkerPort() === next.port2).toBe(true);
  first.port1.close();
  next.port1.close();
});
