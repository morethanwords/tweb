import {storage, clearStorage} from '@/tests/helpers/sessionStorageFake';
import '@/tests/mocks/noPasscode';
import Modes from '@config/modes';
import {accountRecord, AUTH_KEY} from '@/tests/fixtures/authKey';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';
import {makeNetworker} from '@/tests/networkerHarness';
import {MTAuthKey} from '@lib/mtproto/authKey';
import type MTPNetworker from '@lib/mtproto/networker';

const DC_ID = 2;
const DRAIN_TIME = 10000;
const PAUSE = 5000;

async function setup(premium = false) {
  storage.values.account1 = accountRecord(1, DC_ID, {[DC_ID]: AUTH_KEY});
  const opened: MTPNetworker[] = [];
  const closed: MTPNetworker[] = [];
  const {apiManager} = await makeAccountApiManager(1, {
    baseDcId: DC_ID,
    transportType: 'websocket',
    getAuthKeyFromHex: async() => new MTAuthKey(new Uint8Array(256), new Uint8Array(8)),
    rootScope: {premium, dispatchEvent: () => {}},
    dcConfigurator: {chosenServers: {}},
    networkerFactory: {
      getNetworker: (options: any) => {
        const networker = makeNetworker(options);
        opened.push(networker);
        return networker;
      },
      removeNetworker: (networker: MTPNetworker) => closed.push(networker)
    }
  });

  return {apiManager, opened, closed};
}

describe('the connections kept ready for an upload', () => {
  const {pfs} = Modes;

  beforeEach(() => {
    vi.useFakeTimers();
    Modes.pfs = false;
  });

  afterEach(() => {
    vi.useRealTimers();
    Modes.pfs = pfs;
    clearStorage();
  });

  test.each([[false, 3], [true, 6]])('is every one an upload takes, however many times it is asked for (Premium: %s)', async(premium, count) => {
    const {apiManager, opened} = await setup(premium);
    // the second comes while the first is still connecting
    await Promise.all([apiManager.keepUploadReady(), apiManager.keepUploadReady()]);
    await apiManager.keepUploadReady();
    expect(opened).toHaveLength(count);

    opened.forEach((networker) => networker.isOnline = true);
    for(let i = 0; i < count; ++i) {
      ++(await apiManager.getNetworker(DC_ID, {fileUpload: true})).activeRequests;
    }

    expect(opened.map(({activeRequests}) => activeRequests)).toEqual(Array(count).fill(1));
  });

  test('is every one too when an earlier upload has left one open and idle', async() => {
    const {apiManager, opened} = await setup();
    await apiManager.getNetworker(DC_ID, {fileUpload: true});
    opened[0].isOnline = true;
    await apiManager.keepUploadReady();
    expect(opened).toHaveLength(3);
  });

  test.each(['fileUpload', 'fileDownload'])('one more is opened beside a busy one, which takes the requests meanwhile (%s)', async(kind) => {
    const {apiManager, opened} = await setup();
    const get = () => apiManager.getNetworker(DC_ID, {[kind]: true});
    const [first] = await Promise.all([get(), get()]);
    expect(opened).toEqual([first]);

    first.isOnline = true;
    expect(await get()).toBe(first);
    expect(opened).toHaveLength(1);

    first.activeRequests = 1;
    expect(await get()).toBe(first);
    expect(await get()).toBe(first);
    await vi.waitFor(() => expect(opened).toHaveLength(2));

    opened[1].isOnline = true;
    expect(await get()).toBe(opened[1]);
  });

  test('stays for as long as it is asked for, and goes some time after; a download\'s goes as usual', async() => {
    const {apiManager, opened, closed} = await setup();
    const download = await apiManager.getNetworker(DC_ID, {fileDownload: true});
    for(let time = 0; time < DRAIN_TIME * 6; time += PAUSE) {
      await apiManager.keepUploadReady();
      await vi.advanceTimersByTimeAsync(PAUSE);
    }

    expect(opened).toHaveLength(4);
    expect(closed).toEqual([download]);

    await vi.advanceTimersByTimeAsync(DRAIN_TIME * 3);
    expect(closed).toHaveLength(4);
  });

  test('are of no use to a download, which has its own; those are not kept', async() => {
    const {apiManager, opened, closed} = await setup();
    await apiManager.keepUploadReady();
    await apiManager.prepareDownloads(DC_ID);
    expect(opened).toHaveLength(6);

    const downloads = opened.slice(3);
    downloads[0].isOnline = true;
    expect(await apiManager.getNetworker(DC_ID, {fileDownload: true})).toBe(downloads[0]);

    await vi.advanceTimersByTimeAsync(DRAIN_TIME + 1);
    expect(new Set(closed)).toEqual(new Set(downloads));
  });

  test('are not opened for a likely download from a DC with no key yet', async() => {
    const {apiManager, opened} = await setup();
    const auth = vi.fn();
    (apiManager as any).authorizer = {auth};
    await apiManager.prepareDownloads(4);
    expect(opened).toHaveLength(0);
    expect(auth).not.toHaveBeenCalled();
  });

  test('is one once uploads go over HTTP, and the rest are let go', async() => {
    const {apiManager, opened, closed} = await setup();
    await apiManager.keepUploadReady();
    expect(opened).toHaveLength(3);

    apiManager.changeTransportType('https');
    for(let time = 0; time < DRAIN_TIME * 3; time += PAUSE) {
      await apiManager.keepUploadReady();
      await vi.advanceTimersByTimeAsync(PAUSE);
    }

    expect(opened).toHaveLength(3);
    expect(closed).toHaveLength(2);
  });
});
