import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  baseClose: vi.fn(async(_e?: MouseEvent) => {}),
  createObjectURL: vi.fn(() => 'blob:capture'),
  currentCall: undefined as any,
  isCurrentCallDead: vi.fn(async(_checkJoined?: boolean) => 'alive' as const),
  exitPictureInPicture: vi.fn(async() => {}),
  leaveCall: vi.fn(async(_discard?: boolean, _expectedCall?: unknown) => true),
  openBaseMedia: vi.fn(async(_options?: unknown) => {}),
  pictureInPictureElement: undefined as Element | undefined,
  rejoinCall: vi.fn(async() => {}),
  removeAll: vi.fn(),
  revokeObjectURL: vi.fn(),
  videoToImage: vi.fn(),
  usernames: ['public-name']
}));

vi.mock('@components/mediaViewer/base', () => ({
  default: class AppMediaViewerBase {
    public buttons = {
      download: document.createElement('button'),
      forward: document.createElement('button'),
      zoomin: document.createElement('button')
    };
    public content = {mover: document.createElement('div')};
    public log = {error: vi.fn(), bindPrefix: vi.fn(() => Object.assign(vi.fn(), {error: vi.fn()}))};
    public managers = {appGroupCallsManager: {stopRecording: vi.fn()}};
    public wholeDiv = document.createElement('div');

    public close(e?: MouseEvent) { return mocks.baseClose(e); }
    protected _openMedia(options: unknown) { return mocks.openBaseMedia(options); }
    protected setBtnMenuToggle() {}
    protected setListeners() {}
  }
}));
vi.mock('@helpers/listenerSetter', () => ({
  default: class ListenerSetter {
    public add() { return () => {}; }
    public removeAll() { mocks.removeAll(); }
  }
}));
vi.mock('@helpers/listLoader', () => ({default: class ListLoader {}}));
vi.mock('@components/preloader', () => ({
  default: class ProgressivePreloader {
    public attach() {}
    public construct() {}
    public detach() {}
    public setManual() {}
  }
}));
vi.mock('@helpers/dom/clickEvent', () => ({attachClickEvent: vi.fn()}));
vi.mock('@helpers/dom/videoToImage', () => ({videoToImage: mocks.videoToImage}));
vi.mock('@helpers/appWindow', () => ({
  getAppWindow: () => ({
    document: {
      exitPictureInPicture: mocks.exitPictureInPicture,
      get pictureInPictureElement() { return mocks.pictureInPictureElement; }
    }
  })
}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    getChat: vi.fn(),
    serviceMessagePort: {addEventListener: vi.fn()}
  }
}));
vi.mock('@lib/calls/rtmpCallsController', () => ({
  default: {
    addEventListener: vi.fn(),
    get currentCall() { return mocks.currentCall; },
    isCurrentCallDead: mocks.isCurrentCallDead,
    leaveCall: mocks.leaveCall,
    rejoinCall: mocks.rejoinCall
  }
}));
vi.mock('@appManagers/utils/peers/getPeerActiveUsernames', () => ({
  default: () => mocks.usernames
}));
vi.mock('@lib/rtmp/url', () => ({
  getRtmpShareUrl: () => 'https://t.me/public-name',
  getRtmpStreamUrl: () => 'https://stream.invalid/live'
}));
vi.mock('@components/rtmp/adminPopup', () => ({RtmpStartStreamPopup: class {}}));
vi.mock('@components/rtmp/outputDevicePopup', () => ({default: vi.fn()}));
vi.mock('@components/rtmp/recordPopup', () => ({RtmpRecordPopup: class {}}));
vi.mock('@components/popups', () => ({default: {createPopup: vi.fn()}}));
vi.mock('@components/singleTransition', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@helpers/dom/safePlay', () => ({default: vi.fn()}));
vi.mock('@components/rtmp/adminStreamPopup', () => ({AdminStreamPopup: vi.fn()}));
vi.mock('solid-js/web', () => ({render: vi.fn()}));
vi.mock('@components/popups/shareUrl', () => ({default: vi.fn()}));

import {AppMediaViewerRtmp} from '@components/mediaViewer/rtmp';
import deferred from './helpers/deferred';


function makeCall(id: string, peerId: PeerId) {
  return {
    admin: false,
    call: {id, participants_count: 1, pFlags: {}},
    inputCall: {_: 'inputGroupCall', id, access_hash: `${id}-hash`},
    peerId,
    ssrc: 1,
    // * the stream's account
    managers: {
      appChatsManager: {getChat: vi.fn()},
      appProfileManager: {getChatFull: vi.fn()}
    }
  };
}

function makeViewer(call: ReturnType<typeof makeCall>) {
  const viewer = new AppMediaViewerRtmp('');
  Object.assign(viewer as any, {
    joinedCall: call,
    peerId: call.peerId,
    videoPlayer: {
      inPip: false,
      video: document.createElement('video')
    }
  });
  return viewer;
}

describe('RTMP media viewer call ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentCall = undefined;
    mocks.pictureInPictureElement = undefined;
    mocks.openBaseMedia.mockResolvedValue(undefined);
    mocks.rejoinCall.mockResolvedValue(undefined);
    mocks.leaveCall.mockImplementation(async(_discard?: boolean, expectedCall?: unknown) => {
      if(!expectedCall || mocks.currentCall === expectedCall) {
        mocks.currentCall = undefined;
        return true;
      }
      return false;
    });
    Object.defineProperty(URL, 'createObjectURL', {configurable: true, value: mocks.createObjectURL});
    Object.defineProperty(URL, 'revokeObjectURL', {configurable: true, value: mocks.revokeObjectURL});
    AppMediaViewerRtmp.activeInstance = undefined;
    AppMediaViewerRtmp.previousCapture = undefined;
    AppMediaViewerRtmp.previousPeerId = 0 as PeerId;
  });

  it('observes rejected picture-in-picture exits from detached controls', async() => {
    const error = new Error('PiP already changed');
    mocks.exitPictureInPicture.mockRejectedValue(error);
    const call = makeCall('same', (-1001).toPeerId());
    const viewer = makeViewer(call);
    Object.assign((viewer as any).videoPlayer, {
      cancelFullScreen: vi.fn(),
      inPip: true,
      lockControls: vi.fn()
    });
    Object.assign(viewer as any, {adminPanel: document.createElement('div')});
    AppMediaViewerRtmp.activeInstance = viewer;

    (viewer as any).toggleAdminPanel(true);
    AppMediaViewerRtmp.closeActivePip();
    await Promise.resolve();

    expect(mocks.exitPictureInPicture).toHaveBeenCalledTimes(2);
    expect((viewer as any).log.error).toHaveBeenCalledTimes(2);
  });

  it('does not let a delayed close leave a replacement call', async() => {
    const capture = deferred<Blob>();
    mocks.videoToImage.mockReturnValueOnce(capture.promise);
    const oldCall = makeCall('old', (-1001).toPeerId());
    const replacement = makeCall('new', (-1002).toPeerId());
    const viewer = makeViewer(oldCall);
    const oldVideo = (viewer as any).videoPlayer.video as HTMLVideoElement;
    (viewer as any).videoPlayer.inPip = true;
    AppMediaViewerRtmp.activeInstance = viewer;
    mocks.currentCall = oldCall;
    mocks.pictureInPictureElement = oldVideo;

    const closing = viewer.close();
    expect(AppMediaViewerRtmp.activeInstance).toBeUndefined();
    mocks.currentCall = replacement;
    mocks.pictureInPictureElement = document.createElement('video');
    capture.resolve(new Blob(['old']));
    await closing;

    expect(mocks.leaveCall).toHaveBeenCalledWith(false, oldCall);
    expect(mocks.exitPictureInPicture).not.toHaveBeenCalled();
    expect(mocks.currentCall).toBe(replacement);
  });

  it('publishes only the newest thumbnail when closes finish out of order', async() => {
    const oldCapture = deferred<Blob>();
    const newCapture = deferred<Blob>();
    mocks.videoToImage
    .mockReturnValueOnce(oldCapture.promise)
    .mockReturnValueOnce(newCapture.promise);
    const oldCall = makeCall('old', (-1001).toPeerId());
    const newCall = makeCall('new', (-1002).toPeerId());
    const oldViewer = makeViewer(oldCall);
    const newViewer = makeViewer(newCall);

    const closingOld = oldViewer.closeWithoutLeaving();
    const closingNew = newViewer.closeWithoutLeaving();
    newCapture.resolve(new Blob(['new']));
    await closingNew;
    oldCapture.resolve(new Blob(['old']));
    await closingOld;

    expect(mocks.createObjectURL).toHaveBeenCalledTimes(1);
    expect(AppMediaViewerRtmp.previousPeerId).toBe(newCall.peerId);
    expect(AppMediaViewerRtmp.previousCapture).toBe('blob:capture');
  });

  it('rejects an opening viewer when its call changes before listeners attach', async() => {
    const openingMedia = deferred<void>();
    mocks.openBaseMedia.mockReturnValueOnce(openingMedia.promise);
    const call = makeCall('old', (-1001).toPeerId());
    const replacement = makeCall('new', (-1002).toPeerId());
    const viewer = new AppMediaViewerRtmp('');
    mocks.currentCall = call;

    const opening = viewer.openMedia({peerId: call.peerId, isAdmin: false});
    await vi.waitFor(() => expect(mocks.openBaseMedia).toHaveBeenCalledTimes(1));
    mocks.currentCall = replacement;
    openingMedia.resolve();

    await expect(opening).rejects.toThrow('RTMP call changed while opening its viewer');
    await viewer.closeWithoutLeaving();
    expect(mocks.currentCall).toBe(replacement);
  });

  it('does not re-arm a rejoin timer after the viewer closes', async() => {
    const rejoin = deferred<void>();
    mocks.rejoinCall.mockReturnValueOnce(rejoin.promise);
    const call = makeCall('same', (-1001).toPeerId());
    const viewer = makeViewer(call);
    mocks.currentCall = call;

    (viewer as any).rejoin();
    await vi.waitFor(() => expect(mocks.rejoinCall).toHaveBeenCalledTimes(1));
    await viewer.closeWithoutLeaving();
    const schedule = vi.spyOn(window, 'setTimeout');
    rejoin.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(schedule).not.toHaveBeenCalled();
    expect(mocks.currentCall).toBe(call);
    schedule.mockRestore();
  });

  it('leaves a stream it cannot reach any more, never ends it for everyone', async() => {
    vi.useFakeTimers();
    try {
      mocks.isCurrentCallDead.mockRejectedValue(new Error('GROUPCALL_INVALID'));
      const call = {...makeCall('same', (-1001).toPeerId()), admin: true};
      const viewer = makeViewer(call);
      mocks.currentCall = call;

      (viewer as any).retryLoadStream((viewer as any).videoPlayer.video, 'test');
      await vi.advanceTimersByTimeAsync(10e3);

      expect(mocks.isCurrentCallDead).toHaveBeenCalledTimes(6);
      expect(mocks.leaveCall).toHaveBeenCalledTimes(1);
      expect(mocks.leaveCall).toHaveBeenCalledWith(false, call);
    } finally {
      mocks.isCurrentCallDead.mockResolvedValue('alive');
      vi.useRealTimers();
    }
  });
});

describe('RTMP stream share link', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.usernames = ['public-name'];
  });

  function managers(options: {link?: string, canInvite: boolean}) {
    return {
      appChatsManager: {
        getChat: vi.fn(async() => ({_: 'channel'})),
        hasRights: vi.fn(async() => options.canInvite)
      },
      appProfileManager: {
        getChatFull: vi.fn(async() => ({
          _: 'channelFull',
          exported_invite: options.link ? {_: 'chatInviteExported', link: options.link} : undefined
        })),
        getChatInviteLink: vi.fn(async() => 'https://t.me/+made')
      }
    };
  }

  it('shares a public stream’s own link', async() => {
    await expect(AppMediaViewerRtmp.getShareUrl((42).toChatId(), managers({canInvite: false}) as any))
    .resolves.toBe('https://t.me/public-name');
  });

  it('shares a private stream’s existing invite link with anyone', async() => {
    mocks.usernames = [];
    await expect(AppMediaViewerRtmp.getShareUrl((42).toChatId(), managers({link: 'https://t.me/+old', canInvite: false}) as any))
    .resolves.toBe('https://t.me/+old');
  });

  it('lets an admin who may invite make the first link on the click', async() => {
    mocks.usernames = [];
    const m = managers({canInvite: true});
    const shareUrl = await AppMediaViewerRtmp.getShareUrl((42).toChatId(), m as any);
    expect(typeof(shareUrl)).toBe('function');
    // * nothing is made before the click
    expect(m.appProfileManager.getChatInviteLink).not.toHaveBeenCalled();
    await expect((shareUrl as () => Promise<string>)()).resolves.toBe('https://t.me/+made');
    expect(m.appProfileManager.getChatInviteLink).toHaveBeenCalledWith((42).toChatId());
  });

  it('gives nobody else a private stream without a link', async() => {
    mocks.usernames = [];
    await expect(AppMediaViewerRtmp.getShareUrl((42).toChatId(), managers({canInvite: false}) as any))
    .resolves.toBeUndefined();
  });

  it('hides the forward button while there is nothing to share', () => {
    const hidden = new AppMediaViewerRtmp(undefined);
    expect((hidden as any).buttons.forward.classList.contains('hide')).toBe(true);
    const shown = new AppMediaViewerRtmp(() => Promise.resolve('https://t.me/+made'));
    expect((shown as any).buttons.forward.classList.contains('hide')).toBe(false);
  });
});
