import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {constructPlaybackController} from '@/tests/helpers/playbackController';
import '@helpers/peerIdPolyfill';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {Message} from '@layer';

vi.mock('@helpers/animation', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@helpers/animation')>()),
  animateSingle: vi.fn()
}));

let wrapVideo: typeof import('@components/wrappers/video').default;
let controller: typeof import('@components/appMediaPlaybackController').default;
let animateSingle: ReturnType<typeof vi.fn>;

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
  animateSingle = (await import('@helpers/animation')).animateSingle as any;
  constructPlaybackController(controller, async(id: DocId) => ({id, type: 'round'}));
  registerHotReloadGuard({appImManager: {chat: {}}} as any);
}, LOAD_CHAT_BUBBLES_TIMEOUT);

afterEach(() => {
  controller.resetForAccountSwitch();
  document.body.replaceChildren();
});

async function renderRound(message: Message.message) {
  const row = getMiddleware();
  const container = document.createElement('div');
  document.body.append(container);
  let globalVideo: HTMLMediaElement;
  await wrapVideo({
    doc: message.media._ === 'messageMediaDocument' && message.media.document as MyDocument,
    message,
    container,
    boxWidth: 240,
    boxHeight: 240,
    onlyPreview: true,
    autoDownload: {video: 0} as any,
    middleware: row.get(),
    onGlobalMedia: (media) => globalVideo = media
  });

  return {row, container, canvas: container.querySelector('canvas'), globalVideo: () => globalVideo};
}

test('a round\'s row that went no longer draws the video it played', async() => {
  const message = roundMessage();
  const first = await renderRound(message);

  controller.setSearchContext({peerId: PEER_ID, inputFilter: {_: 'inputMessagesFilterRoundVoice'}, useSearch: false});
  controller.setTargets({peerId: PEER_ID, mid: message.mid}, [], []);
  first.globalVideo().dispatchEvent(new Event('play'));
  expect(controller.getPlayingMedia()).toBe(first.globalVideo());
  expect(animateSingle).toHaveBeenCalledWith(expect.any(Function), first.canvas);

  first.row.destroy();
  const second = await renderRound(message);
  expect(second.globalVideo()).toBe(first.globalVideo());

  animateSingle.mockClear();
  second.globalVideo().dispatchEvent(new Event('pause'));
  second.globalVideo().dispatchEvent(new Event('play'));

  expect(animateSingle.mock.calls.map(([, canvas]) => canvas)).toEqual([second.canvas]);
});

test('a round sent after its row went wires nothing up', async() => {
  const message = roundMessage();
  message.pFlags.is_outgoing = true;
  const {row, container} = await renderRound(message);
  const divRound = container.querySelector<HTMLElement & {onLoad: () => void}>('.media-round');

  row.destroy();

  expect(() => divRound.onLoad()).not.toThrow();
});
