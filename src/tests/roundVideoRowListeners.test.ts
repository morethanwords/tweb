// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {constructPlaybackController} from '@/tests/helpers/playbackController';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import {getAnimationInstance} from '@helpers/animation';
import deferredPromise from '@helpers/cancellablePromise';
import '@helpers/peerIdPolyfill';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {Message} from '@layer';

let wrapVideo: typeof import('@components/wrappers/video').default;
let controller: typeof import('@components/appMediaPlaybackController').default;

const PEER_ID = 1000001 as PeerId;

const roundMessage = (): Message.message => {
  const doc = {
    _: 'document',
    id: '1',
    mime_type: 'video/mp4',
    size: 1024,
    type: 'round',
    w: 240,
    h: 240,
    duration: 10,
    supportsStreaming: false
  } as MyDocument;
  return {
    _: 'message',
    mid: 10,
    peerId: PEER_ID,
    fromId: PEER_ID,
    date: 0,
    pFlags: {},
    message: '',
    media: {_: 'messageMediaDocument', pFlags: {}, document: doc}
  } as Message.message;
};

beforeAll(async() => {
  await loadChatBubbles();
  wrapVideo = (await import('@components/wrappers/video')).default;
  controller = (await import('@components/appMediaPlaybackController')).default;
  constructPlaybackController(controller, async(id: DocId) => ({id, type: 'round'}));
  registerHotReloadGuard({appImManager: {chat: {}}} as any);
}, LOAD_CHAT_BUBBLES_TIMEOUT);

afterEach(() => {
  controller.resetForAccountSwitch();
  document.body.replaceChildren();
});

async function renderRound(message: Message.message, options: Partial<Parameters<typeof wrapVideo>[0]> = {}) {
  const row = getMiddleware();
  const container = document.createElement('div');
  document.body.append(container);
  let globalVideo: HTMLMediaElement;
  if(message.media?._ !== 'messageMediaDocument') {
    throw new Error('Expected document media');
  }
  await wrapVideo({
    doc: message.media.document as MyDocument,
    message,
    container,
    boxWidth: 240,
    boxHeight: 240,
    onlyPreview: true,
    autoDownload: {video: 0} as any,
    middleware: row.get(),
    onGlobalMedia: (media) => globalVideo = media,
    ...options
  });

  return {row, container, canvas: container.querySelector('canvas'), globalVideo: () => globalVideo};
}

test('a round\'s row that went no longer draws the video it played', async() => {
  const message = roundMessage();
  const first = await renderRound(message);

  controller.setSearchContext({peerId: PEER_ID, inputFilter: {_: 'inputMessagesFilterRoundVoice'}, useSearch: false});
  controller.setTargets({peerId: PEER_ID, mid: message.mid!}, [], []);
  first.globalVideo().dispatchEvent(new Event('play'));
  expect(controller.getPlayingMedia()).toBe(first.globalVideo());
  expect(getAnimationInstance(first.canvas)).toBeDefined();

  first.row.destroy();
  const second = await renderRound(message);
  expect(second.globalVideo()).toBe(first.globalVideo());
  expect(getAnimationInstance(first.canvas)).toBeUndefined();

  second.globalVideo().dispatchEvent(new Event('pause'));
  second.globalVideo().dispatchEvent(new Event('play'));

  expect(getAnimationInstance(first.canvas)).toBeUndefined();
  expect(getAnimationInstance(second.canvas)).toBeDefined();
  second.row.destroy();
});

test('a press loads a round even with both automatic downloads and autoplay off', async() => {
  const {default: downloads} = await import('@lib/appDownloadManager');
  const request = vi.spyOn(downloads, 'downloadMediaURL').mockReturnValue(deferredPromise<string>());
  const {getCacheContext} = (await import('@lib/apiManagerProxy')).default as any;
  getCacheContext.mockImplementation((media?: MyDocument) => media?._ === 'document' ? {} : undefined);
  const {row, canvas, globalVideo} = await renderRound(roundMessage(), {onlyPreview: false, canAutoplay: false});
  try {
    const play = vi.spyOn(globalVideo(), 'play').mockResolvedValue(undefined);
    expect(request).not.toHaveBeenCalled();
    simulateClickEvent(canvas!);
    await Promise.resolve();
    expect(play).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith({media: expect.objectContaining({type: 'round'})});
  } finally {
    row.destroy();
    getCacheContext.mockReset();
    request.mockRestore();
  }
});

test.each([
  ['on its way waits for it, to play', false],
  ['not loaded by itself starts loading it, to play', true]
])('a press on a round %s', async(_, isManual) => {
  // * the stubbed proxy answers everything with one function: nothing is downloaded, the rest as it was
  const {getCacheContext} = (await import('@lib/apiManagerProxy')).default as any;
  getCacheContext.mockImplementation((media?: MyDocument) => media?._ === 'document' ? {} : undefined);
  const {container, canvas, globalVideo} = await renderRound(roundMessage(), {
    onlyPreview: false,
    canAutoplay: true,
    lazyLoadQueue: {push: vi.fn()} as any
  });
  getCacheContext.mockReset();
  const {preloader} = container as any;
  const cancel = vi.fn(), load = vi.fn();
  preloader.construct();
  preloader.detached = false;
  preloader.setDownloadFunction(load);
  if(isManual) preloader.setManual();
  else preloader.promise = {cancel};

  const play = vi.spyOn(globalVideo(), 'play').mockResolvedValue(undefined);
  vi.spyOn(globalVideo(), 'pause').mockReturnValue(undefined);
  simulateClickEvent(canvas!);

  expect(cancel).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(isManual ? 1 : 0);
  expect(play).toHaveBeenCalledTimes(1);
});

test('a round sent after its row went wires nothing up', async() => {
  const message = roundMessage();
  message.pFlags.is_outgoing = true;
  const {row, container} = await renderRound(message);
  const divRound = container.querySelector<HTMLElement & {onLoad: () => void}>('.media-round');
  expect(divRound).not.toBeNull();

  row.destroy();

  expect(() => divRound!.onLoad()).not.toThrow();
});
