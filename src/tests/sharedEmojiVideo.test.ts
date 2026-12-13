import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import type {SharedEmojiVideo as SharedEmojiVideoType, SyncedPlayer} from '@lib/customEmoji/renderer';
import type CustomEmojiElement from '@lib/customEmoji/element';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import withAppInFrame from '@/tests/helpers/appWindowFrame';

/*
 * A video emoji drawn by the renderers (an editor's in the page, the others' by the compositor) is one video for every
 * renderer that shows it, and the whole of its life is its record's: made and loaded once, its source pinned while it
 * lives, its frames sent while an emoji drawn off the page plays it, moved with the app into a Document PiP window and
 * back, and let go of in one place - once its last emoji is gone. A load that ends after that changes nothing.
 */

const invokeCompositorVoid = vi.fn();
const unpin = vi.fn();
const pinObjectURL = vi.fn((url: string) => unpin);
let mediaLoad: CancellablePromise<void>;
const onMediaLoad = vi.fn(() => mediaLoad);
const videos: HTMLVideoElement[] = [];

vi.mock('@environment/webpSupport', () => ({default: true}));
vi.mock('@environment/webAssemblyBaselineSupport', () => ({default: true}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: new Proxy({getCacheContext: () => ({})} as Record<PropertyKey, any>, {
    get: (target, key) => target[key] ?? ((): undefined => undefined)
  })
}));
vi.mock('@components/wrappers/sticker', () => ({default: vi.fn()}));
vi.mock('@lib/customEmoji/compositorChannels', () => ({ensureCompositor: vi.fn()}));
vi.mock('@lib/customEmoji/compositorMessagePort', () => ({
  default: {
    invokeCompositorVoid: (...args: any[]) => invokeCompositorVoid(...args),
    addEventListener: () => {},
    removeEventListener: () => {}
  }
}));
vi.mock('@helpers/objectUrl', () => ({pinObjectURL: (url: string) => pinObjectURL(url)}));
vi.mock('@helpers/onMediaLoad', () => ({default: () => onMediaLoad()}));
// * a video whose frame callbacks the test runs itself
vi.mock('@helpers/dom/createVideo', () => ({
  default: () => {
    const video = document.createElement('video');
    let lastId = 0;
    const callbacks: Map<number, VideoFrameRequestCallback> = new Map();
    video.requestVideoFrameCallback = vi.fn((callback: VideoFrameRequestCallback) => {
      callbacks.set(++lastId, callback);
      return lastId;
    });
    video.cancelVideoFrameCallback = vi.fn((id: number) => void callbacks.delete(id));
    (video as any).presentFrame = () => {
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach((callback) => callback(0, {} as VideoFrameCallbackMetadata));
    };
    (video as any).pendingFrames = () => callbacks.size;
    video.play = vi.fn(() => {
      Object.defineProperty(video, 'paused', {value: false, configurable: true});
      return Promise.resolve();
    });
    videos.push(video);
    return video;
  }
}));

let SharedEmojiVideo: typeof SharedEmojiVideoType;
let CustomEmojiElementClass: typeof CustomEmojiElement;
let animationIntersector: typeof import('@components/animationIntersector').default;
beforeAll(async() => {
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  // * a frame of a video, which the compositor gets
  vi.stubGlobal('VideoFrame', class {
    constructor(public video: HTMLVideoElement) {}
    close() {}
  });
  ({SharedEmojiVideo} = await import('@lib/customEmoji/renderer'));
  CustomEmojiElementClass = (await import('@lib/customEmoji/element')).default;
  animationIntersector = (await import('@components/animationIntersector')).default;
});

afterEach(() => {
  invokeCompositorVoid.mockClear();
  pinObjectURL.mockClear();
  unpin.mockClear();
  videos.length = 0;
});

const URL = 'blob:emoji';

const makeRecord = () => {
  const syncedPlayer: SyncedPlayer = {player: undefined, middlewares: new Set(), pausedElements: new Set(), key: '1-video'};
  const record = syncedPlayer.video = new SharedEmojiVideo(syncedPlayer);
  return {syncedPlayer, record};
};

/** An emoji of the record's, registered as a renderer registers it: paused till it is drawn */
const makeEmoji = (syncedPlayer: SyncedPlayer) => {
  const element = {paused: true} as CustomEmojiElement;
  syncedPlayer.middlewares.add((() => true) as any);
  syncedPlayer.pausedElements.add(element);
  return element;
};

const play = (syncedPlayer: SyncedPlayer, element: CustomEmojiElement) => {
  element.paused = false;
  syncedPlayer.pausedElements.delete(element);
};

const sentFrames = () => invokeCompositorVoid.mock.calls.filter(([method]) => method === 'videoFrame').length;

describe('the video of a video emoji', () => {
  it('is made and loaded once, however many renderers ask, and is its synced player\'s once loaded', async() => {
    mediaLoad = deferredPromise();
    const {syncedPlayer, record} = makeRecord();
    const first = record.load(URL);
    const second = record.load(URL);
    expect(second, 'the same load').toBe(first);
    expect(videos).toHaveLength(1);
    expect(pinObjectURL).toHaveBeenCalledTimes(1);
    expect(syncedPlayer.player, 'not before it has loaded').toBeUndefined();

    mediaLoad.resolve();
    const video = await first;
    expect(video).toBe(videos[0]);
    expect(video.paused, 'played by its emoji, never on its own').toBe(true);
    expect(syncedPlayer.player).toBe(video);
  });

  it('let go of while it loads, fails the wait and stays let go of when the load ends', async() => {
    mediaLoad = deferredPromise();
    const {syncedPlayer, record} = makeRecord();
    const loading = record.load(URL);
    record.release();
    await expect(loading).rejects.toMatchObject({type: 'MIDDLEWARE'});
    expect(unpin).toHaveBeenCalledTimes(1);
    expect(videos[0].getAttribute('src'), 'its source let go of').toBeNull();

    mediaLoad.resolve();
    await Promise.resolve();
    expect(syncedPlayer.player, 'a load ended after it was let go of is nobody\'s').toBeUndefined();
    await expect(record.load(URL), 'asked again: nothing made').rejects.toMatchObject({type: 'MIDDLEWARE'});
    expect(videos).toHaveLength(1);
  });

  it('that cannot be played fails its load, and is let go of with its emoji', async() => {
    mediaLoad = deferredPromise();
    const {record} = makeRecord();
    const loading = record.load(URL);
    const error = new Error('decode');
    mediaLoad.reject(error);
    await expect(loading).rejects.toBe(error);
    expect(record.load(URL), 'the same failure for the next ask').toBe(loading);
    expect(unpin).not.toHaveBeenCalled();

    record.release();
    expect(unpin).toHaveBeenCalledTimes(1);
  });

  it('sends its frames to the compositor only while an emoji drawn off the page plays it', async() => {
    mediaLoad = deferredPromise();
    mediaLoad.resolve();
    const {syncedPlayer, record} = makeRecord();
    const emoji = makeEmoji(syncedPlayer);
    const editors = makeEmoji(syncedPlayer); // * an editor's, drawn in the page
    const video = await record.load(URL);
    const presentFrame = (video as any).presentFrame as () => void;

    record.drawOffPage([emoji]);
    expect(sentFrames(), 'the one it shows, for the group just attached').toBe(1);
    expect(record.hasFrame).toBe(true);

    play(syncedPlayer, editors);
    presentFrame();
    expect(sentFrames(), 'the editor plays it, the emoji drawn off the page is paused').toBe(1);

    play(syncedPlayer, emoji);
    presentFrame();
    presentFrame();
    expect(sentFrames()).toBe(3);

    record.forget(emoji);
    expect((video as any).pendingFrames(), 'none drawn off the page: no frame waited for').toBe(0);
    presentFrame();
    expect(sentFrames()).toBe(3);
  });

  it('let go of, sends no frame, leaves the compositor and its source', async() => {
    mediaLoad = deferredPromise();
    mediaLoad.resolve();
    const {syncedPlayer, record} = makeRecord();
    const emoji = makeEmoji(syncedPlayer);
    const video = await record.load(URL);
    record.drawOffPage([emoji]);
    play(syncedPlayer, emoji);

    record.release();
    record.release();
    expect(invokeCompositorVoid).toHaveBeenCalledWith('detachPlayer', {playerReqId: record.frameId});
    expect(invokeCompositorVoid.mock.calls.filter(([method]) => method === 'detachPlayer'), 'once').toHaveLength(1);
    expect(unpin).toHaveBeenCalledTimes(1);
    expect(video.getAttribute('src')).toBeNull();
    expect((video as any).pendingFrames()).toBe(0);
  });

  it('goes where the app goes, into another window and back, and goes on playing and giving its frames there', async() => {
    mediaLoad = deferredPromise();
    mediaLoad.resolve();
    const {syncedPlayer, record} = makeRecord();
    const emoji = makeEmoji(syncedPlayer);
    const video = await record.load(URL);
    record.drawOffPage([emoji]);
    play(syncedPlayer, emoji);
    // * as the load anew a move may start leaves it
    Object.defineProperty(video, 'paused', {value: true, configurable: true});

    withAppInFrame((win) => {
      expect(video.ownerDocument, 'in the window the app is in').toBe(win.document);
      expect(video.play, 'played on for its emoji').toHaveBeenCalled();
      expect(video.cancelVideoFrameCallback, 'the frame asked of the tab let go of').toHaveBeenCalled();
      expect((video as any).pendingFrames(), 'asked of the window it is in now').toBe(1);
    });

    expect(video.ownerDocument, 'back in the tab').toBe(document);
    expect((video as any).pendingFrames()).toBe(1);

    record.release();
    withAppInFrame(() => {
      expect(video.ownerDocument, 'let go of, it stays where it was').toBe(document);
    });
  });

  it('stops playing for an emoji taken out of the document to be put back, which is checked again once it is', async() => {
    mediaLoad = deferredPromise();
    mediaLoad.resolve();
    const {syncedPlayer, record} = makeRecord();
    const video = await record.load(URL);
    video.pause = vi.fn();
    // * an emoji of a chat list's row, drawn and playing: the row goes out of the list's window and comes back
    const element = CustomEmojiElementClass.create('1');
    syncedPlayer.middlewares.add((() => true) as any);
    element.renderer = {isSelectable: false, animationGroup: 'test', customEmojis: new Map()} as any;
    element.syncedPlayer = syncedPlayer;
    element.player = video;
    element.paused = false;
    const row = document.createElement('div');
    row.append(element);
    document.body.append(row);

    row.remove();
    expect(element.paused).toBe(true);
    expect(syncedPlayer.pausedElements.has(element)).toBe(true);
    expect(video.pause, 'none of its emoji plays it').toHaveBeenCalled();

    const checkAnimation = vi.spyOn(animationIntersector, 'checkAnimation');
    document.body.append(row);
    expect(checkAnimation.mock.calls.map(([item]) => item.animation), 'played again if it is in view').toContain(element);
    checkAnimation.mockRestore();
    row.remove();
    element.clear();
  });
});
