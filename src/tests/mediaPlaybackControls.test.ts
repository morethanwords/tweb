// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@/tests/helpers/a11yLayer';
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';
import {SETTINGS_INIT} from '@config/state';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {constructPlaybackController} from '@/tests/helpers/playbackController';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {getIconContent} from '@components/icon';
import controller, {AppMediaPlaybackController} from '@components/appMediaPlaybackController';
import VolumeSelector from '@components/volumeSelector';
import ListenerSetter from '@helpers/listenerSetter';
import EmptyListLoader from '@helpers/emptyListLoader';
import {getMediaFromMessageOrRich} from '@appManagers/utils/messages/getMediaFromMessage';
import pressKey from '@/tests/helpers/pressKey';
import {photo, video as videoDoc} from '@/tests/helpers/richMessages';
import {mountVideo} from '@/tests/helpers/videoPlayer';
import I18n from '@lib/langPack';

vi.mock('@lib/rootScope', () => ({default: {addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()}}));
vi.mock('@lib/appDownloadManager', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/animationIntersector', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => ''}));
vi.mock('@components/peerTitle', () => ({default: class {element = document.createElement('span')}}));

beforeAll(() => {
  stubBrowserGlobals();
  constructPlaybackController(controller, async(id) => ({id}));
});

afterEach(() => {
  I18n.forceRTL(undefined);
  controller.resetForAccountSwitch();
  controller.setPlaybackParams(structuredClone(SETTINGS_INIT.playbackParams));
  document.body.replaceChildren();
});

function track(type: 'voice' | 'round' | 'audio' | 'video', mid = 1) {
  return {
    _: 'message', mid, peerId: 7, fromId: 7, date: 1, pFlags: {},
    media: {_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', type, id: String(mid), duration: 60, attributes: []}}
  } as unknown as Message.message;
}

function pausedVoice() {
  const message = track('voice');
  const voice = controller.addMedia({message, autoload: false});
  controller.setMedia(voice, message);
  return voice;
}

function scrub(container: HTMLElement, value: number) {
  const input = container.querySelector('input')!;
  input.valueAsNumber = value;
  input.dispatchEvent(new Event('input'));
}

it('keeps the saved playback choices when startup writes them back before construct', () => {
  const first = new AppMediaPlaybackController();
  const saved = {...SETTINGS_INIT.playbackParams, volume: 0.2, muted: true, boost: 0.5, loop: true};
  first.setPlaybackParams(saved);
  expect(first.getPlaybackParams()).toEqual(saved);

  const {boost, ...legacy} = saved;
  first.setPlaybackParams({...legacy, volume: 1.5} as typeof saved);
  expect(first.getPlaybackParams()).toMatchObject({volume: 1, boost});
});

it('shows the paused voice level and speed again as soon as the video closes', async() => {
  const {default: createChatAudio} = await import('@components/chat/audio');
  const voice = pausedVoice();
  controller.playbackRate = 1.5;
  controller.setGlobalSliderVolume(1.5);
  const panel = createChatAudio({} as any, {} as any);
  document.body.append(panel.container);
  const {viewer, video, player} = await openViewer(track('video', 2));
  scrub(player.volumeSelector.container, 0);
  expect(video.volume).toBe(0);
  const save = vi.fn();
  controller.addEventListener('playbackParams', save);
  await viewer.close();
  controller.removeEventListener('playbackParams', save);
  expect(save).not.toHaveBeenCalled();
  expect(controller.getPlayingMedia()).toBe(voice);
  expect(voice.paused).toBe(true);
  expect(voice.playbackRate).toBe(1.5);
  expect(controller.getGlobalSliderVolume()).toBe(0.5);
  expect(panel.container.querySelector<HTMLInputElement>('.pinned-audio-volume input')!.valueAsNumber).toBe(0.5);
  expect(panel.container.querySelector('.player-volume__icon')!.textContent).not.toBe(getIconContent('volume_off_filled'));
  expect(panel.container.querySelector('.pinned-audio-wrapper-utils .btn-menu-toggle')!.firstElementChild!.textContent)
  .toBe(getIconContent('playback_15'));
  panel.destroy();
});

it('restores the same song level from the playlist and the top bar', () => {
  const song = document.createElement('audio');
  controller.setMedia(song, track('audio'));
  const listeners = new ListenerSetter();
  const top = new VolumeSelector({listenerSetter: listeners, useGlobalVolume: 'auto'});
  scrub(top.container, 0.35);
  scrub(top.container, 0);
  const popup = new VolumeSelector({listenerSetter: listeners, useGlobalVolume: 'auto'});
  popup.onMuteClick();
  expect(song.volume).toBe(0.35);
  popup.container.getBoundingClientRect = () => new DOMRect(0, 0, 100, 10);
  popup.container.dispatchEvent(new MouseEvent('mousedown', {clientX: 5}));
  document.dispatchEvent(new MouseEvent('mousemove', {clientX: 0}));
  document.dispatchEvent(new MouseEvent('mouseup'));
  expect(song.volume).toBe(0);
  top.onMuteClick();
  expect(song.volume).toBe(0.35);
  listeners.removeAll();
});

it.each([[1.5, 1], [0.35, 0.35]])('restores a song after lowering a voice from %s to zero', (level, expected) => {
  pausedVoice();
  const listeners = new ListenerSetter();
  const volume = new VolumeSelector({listenerSetter: listeners, vertical: true, useGlobalVolume: 'auto', maxVolume: 2});
  const click = () => volume.btn.querySelector('.player-volume__icon')!.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
  scrub(volume.container, level);
  volume.container.getBoundingClientRect = () => new DOMRect(0, 0, 10, 200);
  volume.container.dispatchEvent(new MouseEvent('mousedown', {clientY: 190}));
  document.dispatchEvent(new MouseEvent('mousemove', {clientY: 200}));
  document.dispatchEvent(new MouseEvent('mouseup'));
  const song = document.createElement('audio');
  controller.setMedia(song, track('audio', 2));
  volume.setMaxVolume(1);
  volume.setGlobalVolume();
  expect(song.volume).toBe(0);
  click();
  expect(song.muted).toBe(false);
  expect(song.volume).toBe(expected);
  expect(volume.value).toBe(song.volume);
  click();
  expect(song.muted).toBe(true);
  click();
  expect(song.muted).toBe(false);
  listeners.removeAll();
});

it('a portrait video downloads the file named by each quality option in RTL', async() => {
  I18n.forceRTL(true);
  const {default: Base} = await import('@components/mediaViewer/base');
  const docs = [[480, 854], [720, 1280], [1080, 1920]].map(([w, h], i) => ({
    ...videoDoc, id: String(i + 1), size: w * h, attributes: [{_: 'documentAttributeVideo', w, h, duration: 30}]
  }));
  const onDownloadClick = vi.fn();
  const viewer = Object.assign(new Base(new EmptyListLoader(), []), {
    managers: {appDocsManager: {
      getAltDocsByDocument: async() => docs,
      getDoc: async(id: string) => docs.find((doc) => doc.id === id)
    }},
    onDownloadClick
  });
  await viewer['loadQualityLevelsDownloadOptions'](videoDoc);
  const choices = viewer['downloadQualityMenuOptions'].map(({regularText, onClick}) => {
    const label = (regularText as HTMLElement).querySelector<HTMLElement>('.i18n')!;
    onClick!(new MouseEvent('click'));
    return [(I18n.weakMap.get(label) as I18n.IntlElement).key, onDownloadClick.mock.lastCall![1]];
  });
  expect(choices).toEqual([['Hls.SaveIn1080', '3'], ['Hls.SaveIn720', '2'], ['Hls.SaveIn480', '1']]);
});

async function openViewer(message?: Message.message, index?: number) {
  const {default: Base} = await import('@components/mediaViewer/base');
  const viewer = new Base(new EmptyListLoader(), []);
  Object.assign(viewer, {
    managers: {
      appDocsManager: {getAltDocsByDocument: async() => undefined},
      thumbsStorage: {getCacheContext: async() => ({url: 'blob:video'})}
    },
    setMoverToTarget: async() => {
      viewer.dispatchEvent('setMoverBefore');
      return {onAnimationEnd: Promise.resolve()};
    }
  });

  const doc = message ? getMediaFromMessageOrRich(message, index) : videoDoc;
  expect(doc.type).toBe('video');
  await viewer['_openMedia']({
    media: {...doc, mime_type: 'video/mp4', w: 640, h: 480, duration: 60, attributes: []},
    target: document.createElement('div'), fromRight: 0, timestamp: 0, fromId: 'author', noAuthor: true, message
  });
  const video = viewer['content'].mover.querySelector('video')!;
  video.play = vi.fn(async() => {});
  video.pause = video.load = vi.fn();
  await vi.waitFor(() => expect(video.src).toBe('blob:video'));
  video.dispatchEvent(new Event('canplay'));
  await vi.waitFor(() => expect(viewer['videoPlayer']).toBeDefined());
  return {viewer, video, player: viewer['videoPlayer']!};
}

function speedUp() {
  for(let i = 0; i < 2; i++) {
    expect(pressKey(document.body, '=', {code: 'Equal', altKey: true}).defaultPrevented).toBe(true);
  }
}

it.each([false, true])('fullscreen arrows seek five seconds (inline: %s)', async(inline) => {
  const {default: VideoPlayer} = await import('@lib/mediaPlayer');
  I18n.forceRTL(inline);
  const {container, video} = mountVideo();
  Object.defineProperty(video, 'duration', {value: 120});
  const player = new VideoPlayer({video, container, inline, listenKeyboardEvents: inline ? 'fullscreen' : 'always'});
  onTestFinished(() => {
    player.cleanup();
    delete (document as {fullscreenElement?: Element}).fullscreenElement;
  });

  video.currentTime = 40;
  expect(pressKey(video, 'ArrowLeft').defaultPrevented).toBe(false);
  Object.defineProperty(document, 'fullscreenElement', {configurable: true, value: container});
  container.dispatchEvent(new Event('fullscreenchange'));
  pressKey(video, 'ArrowLeft');
  expect(video.currentTime).toBe(35);
  pressKey(video, 'ArrowRight');
  expect(video.currentTime).toBe(40);
});

it('restores the video volume with M in a right-to-left chat', async() => {
  I18n.forceRTL(true);
  const {viewer, video, player} = await openViewer(track('video'));
  scrub(player.volumeSelector.container, 0.3);
  scrub(player.volumeSelector.container, 0);
  pressKey(document.body, 'm', {code: 'KeyM'});
  await viewer.close();
  expect([video.volume, video.muted]).toEqual([0.3, false]);
});

it('changes the poll video speed without speeding up a paused voice or the next round', async() => {
  const voice = pausedVoice();
  const {viewer, video} = await openViewer();
  speedUp();
  const rate = video.playbackRate;
  await viewer.close();
  expect(controller.getPlayingMedia()).toBe(voice);
  const round = document.createElement('video');
  controller.setMedia(round, track('round', 2));
  expect([rate, voice.playbackRate, round.playbackRate]).toEqual([3, 1, 1]);
  expect(controller.getPlaybackParams().playbackRates.video).toBe(3);
});

it('keeps the speed of a video after a photo in a paid album separate from song speed', async() => {
  const message = {
    _: 'message', pFlags: {},
    media: {_: 'messageMediaPaidMedia', stars_amount: 10, extended_media: [
      {_: 'messageExtendedMedia', media: {_: 'messageMediaPhoto', pFlags: {}, photo}},
      {_: 'messageExtendedMedia', media: {_: 'messageMediaDocument', pFlags: {}, document: videoDoc}}
    ]}
  } as Message.message;
  const {viewer, video, player} = await openViewer(message, 1);
  speedUp();
  expect(video.playbackRate).toBe(3);
  player['_onPip'](true);
  video.dispatchEvent(new Event('leavepictureinpicture'));
  player['_onPip'](false);
  expect(video.playbackRate).toBe(3);
  await viewer.close();
  const song = document.createElement('audio');
  controller.setMedia(song, track('audio'));
  expect(song.playbackRate).toBe(1);
  expect(controller.getPlaybackParams().playbackRates.video).toBe(3);
});
