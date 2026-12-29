// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import makeStickerSet from '@/tests/mocks/stickerSet';
import pause from '@helpers/schedulers/pause';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import clearPopups from '@/tests/helpers/clearPopups';

vi.mock('@components/wrappers/sticker', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/wrappers/sticker')>(),
  default: async({doc, div}: {doc: {id: string}, div: HTMLElement}) => {
    div.dataset.docId = doc.id;
  }
}));
vi.mock('@helpers/dom/createStickersContextMenu', () => ({default: () => ({destroy: () => {}})}));
vi.mock('@components/mediaPeek', () => ({default: () => {}}));
vi.mock('@components/buttonMenuToggle', () => ({default: () => document.createElement('div')}));
vi.mock('@components/emoticonsDropdown', () => ({default: {setIgnoreMouseOut: () => {}}}));

let destroyPopups: typeof import('@components/popups/indexTsx')['destroyPopups'];
let showStickersPopup: typeof import('@components/popups/stickers')['default'];

beforeAll(async() => {
  stubComponentGlobals();
  const rootScope = (await import('@lib/rootScope')).default;
  const popups = await import('@components/popups/indexTsx');
  destroyPopups = popups.destroyPopups;
  popups.default.MANAGERS = rootScope.managers = {
    apiManager: {getAppConfig: async() => ({})},
    appStickersManager: {
      getStickerSet: async() => ({set: makeStickerSet('1'), documents: [{_: 'document', id: '7'}]})
    }
  } as any;
  showStickersPopup = (await import('@components/popups/stickers')).default;
}, 120_000);

afterEach(() => clearPopups(destroyPopups));

async function openSet(sendMessageWithDocument: () => Promise<boolean>) {
  showStickersPopup({id: '1', access_hash: '1'} as any, false, {chat: {peerId: 5}, sendMessageWithDocument} as any);
  return vi.waitFor(() => {
    const sticker = document.querySelector<HTMLElement>('.sticker-set-sticker');
    expect(sticker).not.toBeNull();
    return sticker!;
  }, 5000);
}

test.each([
  ['while the first is on its way', 0],
  ['while the popup fades out', 20]
])('a sticker of a set pressed again %s is sent once', async(_when, gap) => {
  const send = vi.fn(async() => true);
  const sticker = await openSet(send);

  simulateClickEvent(sticker);
  if(gap) await pause(gap);
  simulateClickEvent(sticker);
  await pause(50);

  expect(send).toHaveBeenCalledOnce();
});

test('a sticker that was not sent can be pressed again', async() => {
  const send = vi.fn(async() => false);
  const sticker = await openSet(send);

  simulateClickEvent(sticker);
  await pause(20);
  simulateClickEvent(sticker);
  await pause(20);

  expect(send).toHaveBeenCalledTimes(2);
});
