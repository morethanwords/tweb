import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {ApiFileManager} from '@appManagers/apiFileManager';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';

function createManager() {
  const manager = Object.create(ApiFileManager.prototype) as any;
  const download = deferredPromise<Blob>();
  manager.downloadPromises = {model: download};
  manager.downloadWaiters = new Map();
  manager.waiterDownloads = new Map();
  manager.waiterTabs = new Map();
  manager.keptDownloads = new WeakSet();
  manager.cancelDownload = vi.fn();
  return {manager: manager as ApiFileManager & {cancelDownload: ReturnType<typeof vi.fn>}, download};
}

describe('ApiFileManager: a shared download and the tabs waiting for it', () => {
  test('two tabs wait: the first giving up leaves it going, the second calls it off', () => {
    const {manager} = createManager();
    manager.waitForDownload('model', 'tab-a');
    manager.waitForDownload('model', 'tab-b');
    manager.stopWaitingForDownload('tab-a');
    expect(manager.cancelDownload).not.toHaveBeenCalled();
    manager.stopWaitingForDownload('tab-b');
    expect(manager.cancelDownload).toHaveBeenCalledTimes(1);
    expect(manager.cancelDownload).toHaveBeenCalledWith('model');
  });

  test('one tab: its giving up calls it off', () => {
    const {manager} = createManager();
    manager.waitForDownload('model', 'tab-a');
    manager.stopWaitingForDownload('tab-a');
    expect(manager.cancelDownload).toHaveBeenCalledTimes(1);
  });

  test('a giving up that was never counted, or comes twice, calls nothing off', () => {
    const {manager} = createManager();
    manager.stopWaitingForDownload('tab-a');
    manager.waitForDownload('model', 'tab-a');
    manager.waitForDownload('model', 'tab-b');
    manager.stopWaitingForDownload('tab-a');
    manager.stopWaitingForDownload('tab-a');
    expect(manager.cancelDownload).not.toHaveBeenCalled();
  });

  test('once it is done, nobody waits any more: a late giving up calls nothing off, the next download counts anew', async() => {
    const {manager, download} = createManager();
    manager.waitForDownload('model', 'tab-a');
    download.resolve(new Blob());
    await pause(0);
    const next = deferredPromise<Blob>();
    (manager as any).downloadPromises.model = next;
    manager.stopWaitingForDownload('tab-a');
    expect(manager.cancelDownload).not.toHaveBeenCalled();
    manager.waitForDownload('model', 'tab-b');
    manager.stopWaitingForDownload('tab-b');
    expect(manager.cancelDownload).toHaveBeenCalledTimes(1);
  });

  test('a giving up for a download that ended reaches neither the next download of the file nor the tab waiting for it', async() => {
    const {manager, download} = createManager();
    manager.waitForDownload('model', 'tab-a');
    const next = deferredPromise<Blob>();
    (manager as any).downloadPromises.model = next;
    manager.waitForDownload('model', 'tab-b');
    manager.stopWaitingForDownload('tab-a');
    expect(manager.cancelDownload).not.toHaveBeenCalled();
    download.resolve(new Blob());
    await pause(0);
    manager.stopWaitingForDownload('tab-b');
    expect(manager.cancelDownload).toHaveBeenCalledTimes(1);
  });
});

describe('ApiFileManager: a media download asked for by one who may give up', () => {
  const doc = {_: 'document', id: '5', dc_id: 2, access_hash: '1', file_reference: [] as number[], size: 10, mime_type: 'audio/ogg', attributes: [] as any[]} as any;
  const {fileName} = getDownloadMediaDetails({media: doc});

  function createMediaManager() {
    const manager = Object.create(ApiFileManager.prototype) as any;
    manager.downloadPromises = {};
    manager.downloadWaiters = new Map();
    manager.waiterDownloads = new Map();
    manager.waiterTabs = new Map();
    manager.keptDownloads = new WeakSet();
    manager.askingAsWaiter = false;
    manager.appDocsManager = {getDoc: () => doc};
    manager.rootScope = {dispatchEvent: () => {}};
    manager.getDownload = (name: string) => manager.downloadPromises[name];
    manager.download = vi.fn(() => manager.downloadPromises[fileName] = deferredPromise<Blob>());
    manager.cancelDownload = vi.fn();
    return manager as ApiFileManager & {cancelDownload: ReturnType<typeof vi.fn>};
  }

  test('alone: its giving up calls the download off', () => {
    const manager = createMediaManager();
    manager.downloadMediaWaiting({media: doc}, 'job');
    manager.stopWaitingForDownload('job');
    expect(manager.cancelDownload).toHaveBeenCalledWith(fileName);
  });

  test.each([
    ['before it', true],
    ['after it', false]
  ])('the file asked for by its player too (%s): the giving up leaves it going', (_, playerFirst) => {
    const manager = createMediaManager();
    if(playerFirst) manager.downloadMedia({media: doc});
    manager.downloadMediaWaiting({media: doc}, 'job');
    if(!playerFirst) manager.downloadMedia({media: doc});
    manager.stopWaitingForDownload('job');
    expect(manager.cancelDownload).not.toHaveBeenCalled();
  });

  test('asked for as sent: a file of its own name, never the converted one the player keeps', () => {
    const original = getDownloadMediaDetails({media: doc, original: true});
    expect(original.fileName).not.toBe(fileName);
    expect(original.downloadOptions.original).toBe(true);
  });

  test('asked for as sent: an Ogg Opus where the browser plays none is not converted to WAV', () => {
    const manager = Object.create(ApiFileManager.prototype) as any;
    const getConvertMethod = vi.spyOn(manager, 'getConvertMethod');
    manager.log = {bindPrefix: () => Object.assign(() => {}, {error: () => {}})};
    manager.getFileStorage = () => {
      throw new Error('stop');
    };
    expect(() => manager.download({...getDownloadMediaDetails({media: doc, original: true}).downloadOptions})).toThrow('stop');
    expect(getConvertMethod).not.toHaveBeenCalled();
  });

  test('a tab that closes gives up what it waited for: the tab left calls it off alone', () => {
    const {manager} = createManager();
    manager.waitForDownload('model', 'tab-a-1', 1);
    manager.waitForDownload('model', 'tab-a-2', 1);
    manager.waitForDownload('model', 'tab-b', 2);
    manager.stopWaitingForTab(1);
    expect(manager.cancelDownload).not.toHaveBeenCalled();
    manager.stopWaitingForDownload('tab-b');
    expect(manager.cancelDownload).toHaveBeenCalledTimes(1);
    manager.stopWaitingForTab(1);
    expect(manager.cancelDownload).toHaveBeenCalledTimes(1);
  });
});
