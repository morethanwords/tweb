import appManagersManager from '@appManagers/appManagersManager';
import ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';
import StreamWriter from '@lib/files/streamWriter';
import makeError from '@helpers/makeError';

export default class DownloadWriter implements StreamWriter {
  constructor(
    private serviceMessagePort: ServiceMessagePort<true>,
    private downloadId: string,
    private serviceWorkerPort?: MessagePort
  ) {
    this.serviceMessagePort = appManagersManager.getServiceMessagePort();
  }

  // the service worker the download is with has gone: a call to its port would wait for good, as only the calls on their way as it went fail with it
  private isServiceWorkerGone() {
    return !!this.serviceWorkerPort && appManagersManager.getServiceWorkerPort() !== this.serviceWorkerPort;
  }

  public async write(part: Uint8Array, offset?: number) {
    if(this.isServiceWorkerGone()) throw makeError('PORT_DISCONNECTED');
    return this.serviceMessagePort.invoke('downloadChunk', {
      id: this.downloadId,
      chunk: part
    }, undefined, this.serviceWorkerPort);
  }

  public finalize(saveToStorage?: boolean): Promise<Blob> {
    if(this.isServiceWorkerGone()) return Promise.reject(makeError('PORT_DISCONNECTED'));
    return this.serviceMessagePort.invoke('downloadFinalize', this.downloadId, undefined, this.serviceWorkerPort).then(() => undefined as Blob);
  }
}
