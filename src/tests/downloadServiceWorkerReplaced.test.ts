import noop from '@helpers/noop';
import withTimeout from '@helpers/schedulers/withTimeout';
import ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';

const mocks = vi.hoisted(() => ({appManagersManager: {} as Record<string, () => unknown>}));
vi.mock('@appManagers/appManagersManager', () => ({default: mocks.appManagersManager}));

import DownloadStorage from '@lib/files/downloadStorage';

test('a download through a service worker an update replaces fails rather than waits for good', async() => {
  const serviceMessagePort = new ServiceMessagePort<false>();
  const serviceWorkerPort = new MessageChannel().port1;
  serviceMessagePort.attachPort(serviceWorkerPort);
  let currentPort = serviceWorkerPort;
  Object.assign(mocks.appManagersManager, {
    getServiceMessagePort: () => serviceMessagePort,
    getServiceWorkerPort: () => currentPort
  });

  const {deferred, getWriter} = new DownloadStorage().prepareWriting({fileName: 'a.txt', downloadId: '1', size: 1});
  const writer = getWriter();
  const asked = [deferred, writer.write(new Uint8Array(1)), writer.finalize()];
  asked.forEach((promise) => promise.catch(noop));

  serviceMessagePort.detachPort(serviceWorkerPort);
  currentPort = {} as MessagePort;
  asked.push(writer.write(new Uint8Array(1)), writer.finalize());
  asked.slice(-2).forEach((promise) => promise.catch(noop));

  const settled = await withTimeout(Promise.allSettled(asked), 100, 'still waiting');
  expect(settled).toEqual(asked.map(() => ({status: 'rejected', reason: expect.objectContaining({type: 'PORT_DISCONNECTED'})})));
});
