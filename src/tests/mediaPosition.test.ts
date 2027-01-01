// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {constructPlaybackController} from '@/tests/helpers/playbackController';
import {getMiddleware} from '@helpers/middleware';
import rootScope from '@lib/rootScope';
import {AppDocsManager} from '@appManagers/appDocsManager';
import {setAppStateSilent} from '@stores/appState';
import type {AppMediaPlaybackController} from '@components/appMediaPlaybackController';

const MINUTE = 60, PEER_ID = 7 as PeerId;

let controller: AppMediaPlaybackController;
let AppMediaViewer: typeof import('@components/mediaViewer').default;
let AppMediaViewerBase: typeof import('@components/mediaViewer/base').default;
let createAudioElement: typeof import('@components/audio').default;
let trackMediaPosition: typeof import('@components/mediaPosition').trackMediaPosition;

// the account's state in the worker; the tab's copy follows every change of it
const state = {mediaPositions: [] as [string, number][]};
const pushToState = vi.fn((key: 'mediaPositions', value: [string, number][]) => {
  state[key] = value;
  setAppStateSilent(key, structuredClone(value));
});
const appDocsManager = Object.assign(new AppDocsManager(), {appStateManager: {getState: async() => state, pushToState}} as any);

function makeMessage(type: string, duration: number, id = type, mid = 1, videoTimestamp?: number) {
  return {
    _: 'message', id: mid, mid, peerId: PEER_ID, fromId: PEER_ID, date: 1, pFlags: {}, message: '',
    media: {
      _: 'messageMediaDocument', pFlags: {}, video_timestamp: videoTimestamp,
      document: {_: 'document', id, type, duration, supportsStreaming: true, mime_type: type === 'video' ? 'video/mp4' : 'audio/ogg', attributes: []}
    }
  } as any as Message.message;
}

const docOf = (message: Message.message) => (message.media as any).document;

async function playTracked(type: string, duration: number) {
  const media = document.createElement('video');
  await media.play();
  trackMediaPosition(media, docOf(makeMessage(type, duration)), {appDocsManager} as any);
  return media;
}

function playTo(media: HTMLMediaElement, time: number) {
  media.currentTime = time;
  media.dispatchEvent(new Event('timeupdate'));
  return vi.advanceTimersByTimeAsync(5000);
}

function addTrack(message: Message.message) {
  const media = controller.addMedia({message, autoload: false});
  controller.setTargets({peerId: message.peerId!, mid: message.mid!}, [], []);
  return media;
}

beforeAll(async() => {
  stubComponentGlobals();
  ({default: controller} = await import('@components/appMediaPlaybackController'));
  ({default: AppMediaViewer} = await import('@components/mediaViewer'));
  ({default: AppMediaViewerBase} = await import('@components/mediaViewer/base'));
  ({default: createAudioElement} = await import('@components/audio'));
  ({trackMediaPosition} = await import('@components/mediaPosition'));
  rootScope.managers = {apiManager: {getAccountNumber: async() => 1}} as any;
  const getDoc = async(id: DocId) => ({_: 'document', id});
  constructPlaybackController(controller, getDoc);
  controller['managers'] = {...controller['managers'], appDocsManager: Object.assign(appDocsManager, {getDoc})} as any;
}, 120_000);

beforeEach(() => {
  vi.useFakeTimers();
  pushToState('mediaPositions', []);
  pushToState.mockClear();
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function(this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', {value: false, configurable: true});
    this.dispatchEvent(new Event('play'));
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function(this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', {value: true, configurable: true});
  });
});

afterEach(() => {
  controller.resetForAccountSwitch();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test.each([
  ['video', 1, true],
  ['voice', 5, true],
  ['audio', 10, true],
  ['round', 60, false],
  ['gif', 60, false]
])('a %s is remembered from %i min: %s', async(type, minutes, isKept) => {
  const watch = async(duration: number) => playTo(await playTracked(type, duration), 30);
  await watch(minutes * MINUTE - 1);
  expect(state.mediaPositions).toEqual([]);
  await watch(minutes * MINUTE);
  expect(state.mediaPositions).toEqual(isKept ? [[type, 30]] : []);
});

test('the place is written once in a while, the last one too, and forgotten next to either end', async() => {
  const media = await playTracked('video', 10 * MINUTE);
  for(let time = 100; time < 104; time += 0.25) {
    media.currentTime = time;
    media.dispatchEvent(new Event('timeupdate'));
    await vi.advanceTimersByTimeAsync(250);
  }
  expect(pushToState.mock.calls.length).toBeLessThanOrEqual(3);
  await vi.advanceTimersByTimeAsync(2000);
  expect(state.mediaPositions).toEqual([['video', 103.75]]);

  await playTo(media, 10 * MINUTE - 4);
  expect(state.mediaPositions).toEqual([]);
  await playTo(media, 200);
  await playTo(media, 3);
  expect(state.mediaPositions).toEqual([]);

  pushToState.mockClear();
  await playTo(media, 4);
  expect(pushToState).not.toHaveBeenCalled();
});

test('the end is that of the file itself when its message names a later one', async() => {
  const media = await playTracked('audio', 11 * MINUTE);
  Object.defineProperty(media, 'duration', {value: 10.5 * MINUTE});
  await playTo(media, 10 * MINUTE);
  expect(state.mediaPositions).toEqual([['audio', 10 * MINUTE]]);
  await playTo(media, 10.5 * MINUTE);
  expect(state.mediaPositions).toEqual([]);
});

test('a pause writes the place at once', async() => {
  const media = await playTracked('video', 10 * MINUTE);
  for(const time of [6, 300]) {
    media.currentTime = time;
    media.dispatchEvent(new Event('timeupdate'));
  }
  // its source goes away as it is closed, before the event comes
  media.currentTime = 0;
  media.dispatchEvent(new Event('pause'));
  await vi.advanceTimersByTimeAsync(0);
  expect(state.mediaPositions).toEqual([['video', 300]]);
});

test.each(['video', 'audio'])('seeking a paused %s to the start forgets the old position', async(type) => {
  const message = makeMessage(type, 60 * MINUTE);
  const media = type === 'video' ? document.createElement('video') : addTrack(message);
  if(type === 'video') trackMediaPosition(media, docOf(message), {appDocsManager} as any);
  Object.defineProperty(media, 'readyState', {value: media.HAVE_ENOUGH_DATA});
  await media.play();
  await playTo(media, 300);
  media.pause();
  media.dispatchEvent(new Event('pause'));
  await vi.advanceTimersByTimeAsync(5000);
  expect(state.mediaPositions).toEqual([[type, 300]]);

  controller.seekTo({action: 'seekto', seekTime: 0}, media);
  media.dispatchEvent(new Event('timeupdate'));
  await vi.advanceTimersByTimeAsync(5000);
  expect(state.mediaPositions).toEqual([]);
});

test('256 files are remembered, the one played longest ago goes', async() => {
  for(let i = 0; i < 256; ++i) await appDocsManager.saveMediaPosition('doc' + i, 10);
  await appDocsManager.saveMediaPosition('doc0', 20);
  await appDocsManager.saveMediaPosition('new', 30);
  expect(state.mediaPositions).toHaveLength(256);
  expect(state.mediaPositions.map(([docId]) => docId)).not.toContain('doc1');
  expect(state.mediaPositions.slice(-2)).toEqual([['doc0', 20], ['new', 30]]);
});

test('a podcast goes on from where it was left after another track, in another chat too', async() => {
  const podcast = addTrack(makeMessage('audio', 60 * MINUTE, 'podcast', 1));
  Object.defineProperty(podcast, 'readyState', {value: podcast.HAVE_ENOUGH_DATA});
  await podcast.play();
  await playTo(podcast, 1800);

  const voice = addTrack(makeMessage('voice', 10, 'voice', 2));
  await voice.play();
  podcast.dispatchEvent(new Event('timeupdate'));
  await vi.advanceTimersByTimeAsync(5000);
  expect(podcast.currentTime).toBe(0);
  expect(voice.currentTime).toBe(0);

  // `play` comes when a loaded track is already moving
  podcast.currentTime = 0.02;
  await podcast.play();
  expect(podcast.currentTime).toBe(1800);

  const copy = addTrack(makeMessage('audio', 60 * MINUTE, 'podcast', 3));
  await copy.play();
  expect(copy.currentTime).toBe(1800);
});

test('a moment put before the play is kept, and a pause is not a new start', async() => {
  pushToState('mediaPositions', [['podcast', 1800]]);
  const podcast = addTrack(makeMessage('audio', 60 * MINUTE, 'podcast'));
  podcast.currentTime = 90;
  await podcast.play();
  expect(podcast.currentTime).toBe(90);

  controller.pause();
  podcast.currentTime = 0;
  await podcast.play();
  expect(podcast.currentTime).toBe(0);
});

test.each([0, 90])('a link to second %i of a podcast wins over where it was left', async(timestamp) => {
  pushToState('mediaPositions', [['podcast', 1800]]);
  const message = makeMessage('audio', 60 * MINUTE, 'podcast');
  const middleware = getMiddleware();
  const row = await createAudioElement({message, middleware: middleware.get()});
  row.playWithTimestamp(timestamp);
  await vi.advanceTimersByTimeAsync(0);
  expect(controller.getPlayingDetails()!.media).toBe(row.audio);
  expect(row.audio!.currentTime).toBe(timestamp);
  middleware.destroy();
});

test.each([
  ['the moment asked for', 90, 1800, 90],
  ['the start asked for', 0, 1800, 0],
  ['where it was left', undefined, 1800, 1800],
  ['where the sender has cut it to', undefined, undefined, 300]
])('a video opens at %s', async(_, asked, left, expected) => {
  if(left) pushToState('mediaPositions', [['video', left]]);
  const open = vi.spyOn(AppMediaViewerBase.prototype as any, '_openMedia').mockResolvedValue(undefined);
  const viewer = new AppMediaViewer();
  viewer['managers'] = {
    appDocsManager,
    appPeersManager: {noForwards: async() => false},
    appMessagesManager: {canForward: async() => true, canDeleteMessage: async() => false}
  } as any;
  viewer.openMedia({message: makeMessage('video', 60 * MINUTE, 'video', 1, 300), mediaTimestamp: asked});
  expect(open.mock.calls[0][0]).toMatchObject({mediaTimestamp: expected});
});
