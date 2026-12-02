import noop from '@helpers/noop';
import withTimeout from '@helpers/schedulers/withTimeout';
import ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';

const mocks = vi.hoisted(() => ({appManagersManager: {} as Record<string, () => unknown>}));
vi.mock('@appManagers/appManagersManager', () => ({default: mocks.appManagersManager}));

import DownloadStorage from '@lib/files/downloadStorage';

// * A download is written through the service worker of the moment. An update that replaced it took the port with it,
// * and what the worker had asked of it for no port in particular - the download, its chunks, its end - waited for
// * good, and the download with it. Asked of that service worker's own port, they fail as it goes
test('a download through a service worker an update replaces fails rather than waits for good', async() => {
  const serviceMessagePort = new ServiceMessagePort<false>();
  // * the service worker's end, which answers nothing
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

  // * as AppManagersManager.onServiceWorkerPort does once an update has put another service worker in its place
  serviceMessagePort.detachPort(serviceWorkerPort);
  currentPort = {} as MessagePort;
  // * and what the download asks of it after that
  asked.push(writer.write(new Uint8Array(1)), writer.finalize());
  asked.slice(-2).forEach((promise) => promise.catch(noop));

  const settled = await withTimeout(Promise.allSettled(asked), 100, 'still waiting');
  expect(settled).toEqual(asked.map(() => ({status: 'rejected', reason: expect.objectContaining({type: 'PORT_DISCONNECTED'})})));
});
