// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appSearchSuperUi';
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import '@/tests/helpers/a11yLayer';
import deferredPromise from '@helpers/cancellablePromise';
import {fileInMessage} from '@/tests/helpers/wrapDocumentFixture';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {getMiddleware} from '@helpers/middleware';
import {onTestFinished} from 'vitest';

vi.mock('@lib/rootScope', () => ({default: {myId: 0, managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn()}}));
vi.mock('@components/animationIntersector', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/audioTranscription', () => ({}));
vi.mock('@components/searchGroup', () => ({}));
vi.mock('@components/lazyLoadQueue', () => ({default: class {}}));
vi.mock('@lib/appDownloadManager', () => ({default: {downloadMediaURL: vi.fn()}}));

beforeAll(() => {
  stubComponentGlobals();
  vi.doUnmock('@components/wrappers/document');
  vi.doUnmock('@components/icon');
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function recording(type: 'audio' | 'voice', ready = true) {
  const {default: controller} = await import('@components/appMediaPlaybackController');
  const owner = getMiddleware();
  onTestFinished(() => owner.destroy());
  const voice = type === 'voice';
  const {message} = fileInMessage({
    _: 'document', type, id: '42', duration: 60, size: 123000, mime_type: voice ? 'audio/ogg' : 'audio/mpeg',
    attributes: [{
      _: 'documentAttributeAudio', duration: 60, pFlags: {voice},
      ...(voice ? {waveform: new Uint8Array(63).fill(100)} : {title: 'Noon', performer: 'Alice'})
    }]
  });
  const audio = document.createElement('audio');
  if(ready) audio.src = 'blob:ready';
  let paused = !voice;
  Object.defineProperties(audio, {
    duration: {value: 60}, readyState: {value: ready ? 4 : 0}, paused: {get: () => paused}
  });
  audio.play = vi.fn(async() => { paused = false; });
  audio.pause = vi.fn(() => { paused = true; });
  vi.spyOn(controller, 'addMedia').mockReturnValue(audio);
  vi.spyOn(controller, 'setSearchContext').mockReturnValue(false);
  return {audio, message, middleware: owner.get(), owner, controller};
}

test.each(['chat', 'shared music'])('pressing the song title in %s toggles playback once', async(place) => {
  const {audio, message, middleware} = await recording('audio');
  const inputFilter = 'inputMessagesFilterMusic';
  const searchContext = {peerId: message.peerId, inputFilter: {_: inputFilter}, useSearch: false};
  let row: HTMLElement;
  if(place === 'chat') {
    const {default: wrapGroupedDocuments} = await import('@components/wrappers/groupedDocuments');
    row = document.createElement('div');
    row.className = 'bubble';
    await wrapGroupedDocuments({
      message, middleware, messageDiv: row, bubble: row, chat: {},
      albumMustBeRenderedFull: false, sizeType: 'documentName', searchContext
    } as any);
  } else {
    const {default: AppSearchSuper} = await import('@components/appSearchSuper');
    ({element: row} = await AppSearchSuper.prototype['processDocumentFilter'].call({
      showSender: false, nextRates: {}, copySearchContext: () => searchContext
    } as any, {message, inputFilter, middleware} as any));
  }
  document.body.append(row);
  const title = row.querySelector<HTMLElement>('.audio-title-text')!;
  expect(title.textContent).toContain('Noon');
  row.classList.add('is-selecting');
  title.click();
  row.classList.remove('is-selecting');
  expect(audio.play).not.toHaveBeenCalled();
  title.click();
  expect(audio.play).toHaveBeenCalledOnce();
  title.click();
  expect(audio.pause).toHaveBeenCalledOnce();
  row.querySelector<HTMLElement>('.audio-toggle')!.click();
  expect(audio.play).toHaveBeenCalledTimes(2);
  if(place === 'shared music') {
    const button = row.querySelector<HTMLElement>('.audio-title[role="button"]')!;
    button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
    expect(audio.pause).toHaveBeenCalledTimes(2);
  }
}, 120_000);

test('a song title starts a download and leaves cancellation to the download button', async() => {
  const {audio, message, middleware, controller} = await recording('audio', false);
  onTestFinished(() => controller.willBePlayed(undefined));
  const {default: wrapDocument} = await import('@components/wrappers/document');
  const {default: downloads} = await import('@lib/appDownloadManager');
  const download = deferredPromise<string>();
  download.cancel = vi.fn();
  const fetchAudio = vi.mocked(downloads.downloadMediaURL).mockReturnValueOnce(download).mockReturnValueOnce(deferredPromise<string>());
  const load = vi.spyOn(controller, 'resolveWaitingForLoadMedia');
  const row = await wrapDocument({message, middleware, playOnClick: true});
  document.body.append(row);
  const title = row.querySelector<HTMLElement>('.audio-title-text')!;
  title.click();
  expect(load).toHaveBeenCalledOnce();
  title.click();
  expect(download.cancel).not.toHaveBeenCalled();
  expect(fetchAudio).toHaveBeenCalledOnce();
  download.reject(new Error('cancelled'));
  await vi.waitFor(() => expect(row.querySelector('.preloader-container.manual')).toBeTruthy());
  title.click();
  expect(fetchAudio).toHaveBeenCalledTimes(2);
  expect(controller.willBePlayedMedia).toBe(audio);
});

test.each([
  ['the size under the title plays a song in a chat', false, '.audio-description', 1],
  ['the size under the title leads to the message in a list', true, '.audio-description', 0],
  ['the time of the message does not play', false, '.time', 0]
])('%s', async(_, clickable, selector, times) => {
  const {audio, message, middleware} = await recording('audio');
  const {default: wrapDocument} = await import('@components/wrappers/document');
  const row = await wrapDocument({message, middleware, clickable, playOnClick: true});
  document.body.append(row);
  onTestFinished(() => row.remove());
  row.append(Object.assign(document.createElement('span'), {className: 'time'}));
  row.querySelector<HTMLElement>(selector)!.click();
  expect(audio.play).toHaveBeenCalledTimes(times);
  expect(row.classList.contains('cursor-pointer')).toBe(!clickable);
});

async function roundTranscript(ready = true) {
  const {default: wrapDocument} = await import('@components/wrappers/document');
  const {message} = fileInMessage({
    _: 'document', type: 'round', id: '42', duration: 30, size: 123000, mime_type: 'video/mp4',
    attributes: [{_: 'documentAttributeVideo', duration: 30, w: 240, h: 240, pFlags: {round_message: true}}]
  });
  const owner = getMiddleware();
  onTestFinished(() => owner.destroy());
  const video = document.createElement('video');
  if(ready) video.src = 'blob:ready';
  const row = await wrapDocument({message, middleware: owner.get(), globalMedia: video, shouldWrapAsVoice: true});
  document.body.append(row);
  return {owner, video, row};
}

test('a round transcript only requests the shared video on a press', async() => {
  const {default: downloads} = await import('@lib/appDownloadManager');
  const {default: controller} = await import('@components/appMediaPlaybackController');
  onTestFinished(() => controller.willBePlayed(undefined));
  vi.spyOn(controller, 'setSearchContext').mockReturnValue(false);
  const request = vi.mocked(downloads.downloadMediaURL).mockClear().mockReturnValue(deferredPromise<string>());
  const {row, video} = await roundTranscript(false);
  vi.spyOn(video, 'play').mockResolvedValue(undefined);
  expect(request).not.toHaveBeenCalled();
  row.querySelector<HTMLElement>('.audio-toggle')!.click();
  expect(request).toHaveBeenCalledOnce();
  expect(controller.willBePlayedMedia).toBe(video);
});

test('returning to the tab skips the progress bar of a closed round transcript', async() => {
  const {owner, video, row} = await roundTranscript();
  const seek = row.querySelector<HTMLInputElement>('.progress-line__seek')!;
  video.currentTime = 8;
  video.dispatchEvent(new Event('play'));
  expect(seek.valueAsNumber).toBe(8);
  owner.destroy();
  video.currentTime = 12;
  document.dispatchEvent(new Event('visibilitychange'));
  expect(seek.valueAsNumber).toBe(8);
});

test('dragging a voice message keeps seeking outside the waveform until release', async() => {
  const {audio, message, middleware, owner} = await recording('voice');
  const {default: createAudioElement} = await import('@components/audio');
  const row = await createAudioElement({message, middleware});
  row.dir = 'rtl';
  document.body.append(row);
  const wave = row.querySelector<SVGSVGElement>('svg.audio-waveform-bars')!;
  const width = Number(wave.getAttribute('width'));
  wave.getBoundingClientRect = () => new DOMRect(80, 0, width, 23);
  const mouse = (target: EventTarget, name: string, part: number, y: number) => {
    const event = new MouseEvent(name, {bubbles: name !== 'mouseleave', clientX: 80 + width * part, clientY: y});
    Object.defineProperty(event, 'offsetX', {value: width * part});
    target.dispatchEvent(event);
  };
  const touch = new Event('touchstart', {bubbles: true, cancelable: true});
  wave.dispatchEvent(touch);
  expect(touch.defaultPrevented).toBe(false);

  mouse(wave, 'mousedown', 0.25, 10);
  expect(audio.currentTime).toBeCloseTo(15);
  mouse(wave, 'mousemove', 0.5, 15);
  expect(audio.currentTime).toBeCloseTo(30);
  mouse(wave, 'mouseleave', 0.5, 25);
  mouse(document.body, 'mousemove', 0.75, 38);
  expect(audio.currentTime).toBeCloseTo(45);
  mouse(document.body, 'mousemove', -0.5, 38);
  expect(audio.currentTime).toBe(0);
  mouse(document.body, 'mousemove', 1.5, 38);
  expect(audio.currentTime).toBeCloseTo(59.99);
  expect(audio.paused).toBe(true);
  mouse(document.body, 'mouseup', 0.75, 38);
  expect(audio.play).toHaveBeenCalledOnce();
  mouse(document.body, 'mousemove', 0.9, 40);
  expect(audio.currentTime).toBeCloseTo(45);

  audio.pause();
  mouse(wave, 'mousedown', 0.5, 10);
  mouse(wave, 'mouseup', 0.5, 10);
  expect(audio.currentTime).toBeCloseTo(30);
  expect(audio.paused).toBe(false);

  mouse(wave, 'mousedown', 0.25, 10);
  owner.destroy();
  mouse(document.body, 'mouseup', 0.5, 30);
  expect(audio.currentTime).toBeCloseTo(15);
  expect(audio.paused).toBe(true);
});
