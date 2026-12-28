import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  showWebAppAccessPopup: vi.fn(),
  toastNew: vi.fn()
}));

vi.mock('@components/popups/webAppLocationAccess', () => ({default: mocks.showWebAppAccessPopup}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));

import createWebAppMediaAccess from '@components/webAppMediaAccess';
import pause from '@helpers/schedulers/pause';
import {stubMediaDevices} from '@/tests/helpers/mediaDevices';
import type {BotFrameAccess} from '@appManagers/appBotsManager';

const BOT_ID = 7 as BotId;

function setup(stored: BotFrameAccess = {}, devices: Partial<MediaDeviceInfo>[] = [{kind: 'videoinput'}, {kind: 'audioinput'}]) {
  stubMediaDevices(devices);

  const events: Array<{name: string, data: any}> = [];
  const options = {
    botId: BOT_ID,
    managers: {
      appBotsManager: {
        getBotFrameAccess: vi.fn(async() => ({...stored})),
        setBotFrameAccess: vi.fn(async() => {})
      }
    } as any,
    sendEvent: (name: string, data: any) => events.push({name, data}),
    onAllowChanged: vi.fn(),
    restart: vi.fn(),
    onReloadRequired: vi.fn()
  };
  const access = createWebAppMediaAccess(options as any);
  return {access, events, options};
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a mini app\'s camera and microphone', () => {
  test('are not asked for until the app asks, and the frame gets only what the bot is allowed', async() => {
    const {access, events} = setup({camera: true, microphone: false});
    await access.load();
    await Promise.resolve();

    access.check();

    expect(access.getAllowFeatures()).toEqual(['camera;']);
    expect(events).toEqual([{
      name: 'media_access_checked',
      data: {supported: true, camera: 'granted', microphone: 'denied', reload_required: false}
    }]);
  });

  test('of a device without them are unavailable', async() => {
    const {access, events} = setup({}, [{kind: 'audioinput'}]);
    await access.load();
    await pause(0);

    access.check();

    expect(events[0].data).toMatchObject({camera: 'unavailable', microphone: 'not_requested'});
  });

  test('asked for are asked of the user once, and reach the app on its next load', async() => {
    const {access, events, options} = setup();
    await access.load();

    access.request({camera: true, microphone: true});
    expect(mocks.showWebAppAccessPopup).toHaveBeenCalledTimes(1);
    expect(mocks.showWebAppAccessPopup.mock.calls[0][0]).toMatchObject({media: ['camera', 'microphone']});

    // * a second request while the user decides is answered with what is known
    access.request({camera: true});
    expect(mocks.showWebAppAccessPopup).toHaveBeenCalledTimes(1);
    expect(events.pop()).toEqual({
      name: 'media_access_requested',
      data: {camera: 'not_requested', microphone: 'not_requested', reload_required: false}
    });

    await mocks.showWebAppAccessPopup.mock.calls[0][0].onFinish(true);

    expect(options.managers.appBotsManager.setBotFrameAccess).toHaveBeenCalledWith(BOT_ID, {camera: true, microphone: true});
    expect(access.getAllowFeatures()).toEqual(['camera;', 'microphone;']);
    expect(options.onAllowChanged).toHaveBeenCalled();
    expect(options.onReloadRequired).toHaveBeenLastCalledWith(true);
    expect(events.pop()).toEqual({
      name: 'media_access_requested',
      data: {camera: 'granted', microphone: 'granted', reload_required: true}
    });

    access.markApplied();
    expect(access.isReloadRequired()).toBe(false);
    expect(options.onReloadRequired).toHaveBeenLastCalledWith(false);
  });

  test('decided once are not asked about again', async() => {
    const {access, events} = setup({camera: false});
    await access.load();

    access.request({camera: true});

    expect(mocks.showWebAppAccessPopup).not.toHaveBeenCalled();
    expect(events).toEqual([{
      name: 'media_access_requested',
      data: {camera: 'denied', microphone: 'not_requested', reload_required: false}
    }]);
  });

  test('allowed elsewhere are told to the app as a change', async() => {
    const {access, events} = setup({camera: false});
    await access.load();

    access.onAccessChanged({camera: true});

    expect(events).toEqual([{
      name: 'media_access_changed',
      data: {camera: 'granted', microphone: 'not_requested', reload_required: true}
    }]);
  });

  test('taken back restart the app: the browser cannot stop a capture it gave', async() => {
    const {access, events, options} = setup({camera: true, microphone: true});
    await access.load();

    access.onAccessChanged({camera: false, microphone: true});

    expect(options.restart).toHaveBeenCalledTimes(1);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'BotMediaAccess.CameraRevoked'});
    expect(access.getAllowFeatures()).toEqual(['microphone;']);
    expect(events).toEqual([]);
  });

  test('taken back while the app waits for another answer restart the app all the same', async() => {
    const {access, options} = setup({camera: true});
    await access.load();

    access.request({microphone: true});
    access.onAccessChanged({camera: false});

    expect(options.restart).toHaveBeenCalledTimes(1);
  });

  test('allowed then taken back before a reload restart the app: it may have loaded with them', async() => {
    const {access, options} = setup({camera: false});
    await access.load();

    access.onAccessChanged({camera: true});
    access.onAccessChanged({camera: false});

    expect(options.restart).toHaveBeenCalledTimes(1);
  });
});

describe('a mini app\'s location', () => {
  test.each([[undefined, []], [false, []], [true, ['geolocation;']]])('is in its frame only once allowed to the bot: %s', async(geolocation, features) => {
    const {access} = setup({geolocation});
    await access.load();
    expect(access.getAllowFeatures()).toEqual(features);
  });

  test('allowed while the app is open asks for no reload: the app is answered with it', async() => {
    const {access, events, options} = setup();
    await access.load();

    access.onAccessChanged({geolocation: true});

    expect(access.getAllowFeatures()).toEqual(['geolocation;']);
    expect(options.onAllowChanged).toHaveBeenCalledTimes(1);
    expect(options.onReloadRequired).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });

  test('taken back restarts the app: its frame may read it', async() => {
    const {access, options} = setup({geolocation: true});
    await access.load();

    access.onAccessChanged({geolocation: false});

    expect(options.restart).toHaveBeenCalledTimes(1);
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'BotMediaAccess.LocationRevoked'});
    expect(access.getAllowFeatures()).toEqual([]);
  });
});
