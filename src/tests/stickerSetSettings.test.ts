// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {Component} from 'solid-js';
import EventListenerBase from '@helpers/eventListenerBase';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import {getStickerSetInputById} from '@appManagers/utils/stickers/getStickerSetInput';
import rootScope from '@lib/rootScope';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import clearPopups from '@/tests/helpers/clearPopups';
import {openContextMenu} from '@/tests/helpers/contextMenuCapture';
import makeStickerSet from '@/tests/mocks/stickerSet';

vi.mock('@lib/apiManagerProxy', async() => {
  const {createApiManagerProxyMock} = await import('@/tests/mocks/apiManagerProxy');
  return {default: createApiManagerProxyMock()};
});
vi.mock('@environment/touchSupport', () => ({default: false}));
vi.mock('@helpers/dom/createContextMenu', () => import('@/tests/helpers/contextMenuCapture'));
vi.mock('@components/emoticonsDropdown/search', () => ({default: () => {}}));
vi.mock('@components/wrappers/stickerSetThumb', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/sticker', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/wrappers/sticker')>(),
  default: async({doc, div}: {doc: {id: string}, div: HTMLElement}) => {
    div.classList.add('media-sticker-wrapper');
    div.dataset.docId = doc.id;
  }
}));

const sendMessageWithDocument = vi.fn(async() => true);
const set = makeStickerSet('33', {installed_date: 1, pFlags: {creator: true}});
const doc = {_: 'document', id: '101', sticker: 1, type: 'sticker', attributes: [], stickerSetInput: getStickerSetInputById(set)};
let destroyPopups: typeof import('@components/popups/indexTsx')['destroyPopups'];

beforeAll(async() => {
  stubComponentGlobals();
  const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  await import('@components/emoticonsDropdown');
  const {useStickersDropdown} = await import('@components/popups/createPoll/stickersDropdown');
  const chat = {peerId: 123};
  registerHotReloadGuard({
    Row: (await import('@components/rowTsx')).default,
    i18n: (await import('@lib/langPack')).i18n,
    wrapEmojiText: (await import('@lib/richTextProcessor/wrapEmojiText')).default,
    appImManager: Object.assign(new EventListenerBase(), {chat: {...chat, input: {chat, sendMessageWithDocument}}}),
    onMediaCaptionClick: () => {},
    useStickersDropdown
  } as any);
  const popups = await import('@components/popups/indexTsx');
  destroyPopups = popups.destroyPopups;
  const list = async() => ({count: 1, sets: [set]});
  popups.default.MANAGERS = rootScope.managers = {
    apiManager: {getLimit: async() => 5, getAppConfig: async() => ({})},
    appReactionsManager: {getQuickReaction: async() => {}},
    appDocsManager: {getDoc: async() => doc},
    appStickersManager: {
      getAllStickers: list,
      getArchivedStickers: list,
      getStickerSet: async() => ({set, documents: [doc], packs: []}),
      getFavedStickersStickers: async() => [],
      getRecentStickersStickers: async() => [doc]
    }
  } as any;
  (await import('@stores/appSettings')).setAppSettingsSilent({stickers: {suggest: 'all'}});
}, 120_000);

afterEach(async() => {
  await clearPopups(destroyPopups);
  sendMessageWithDocument.mockClear();
});

async function pressSticker() {
  const tile = await vi.waitUntil(() => document.querySelector<HTMLElement>('.popup-stickers .sticker-set-sticker'));
  expect(tile.dataset.docId).toBe(doc.id);
  tile.click();
}

async function openSettings(component: Component) {
  const {renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab');
  const container = document.body.appendChild(document.createElement('div'));
  const tab = {
    container,
    managers: rootScope.managers,
    listenerSetter: new ListenerSetter(),
    middlewareHelper: getMiddleware(),
    scrollable: {append: container.append.bind(container), checkForTriggers: vi.fn()}
  };
  const rendered = renderSolidJSTab(component, tab as any, container);
  onTestFinished(() => {
    rendered.dispose();
    tab.listenerSetter.removeAll();
    tab.middlewareHelper.destroy();
  });
  await rendered.ready;
  return Array.from(container.querySelectorAll<HTMLElement>('.row'));
}

test.each([
  ['installed', () => import('@components/sidebarLeft/tabs/stickersAndEmoji')],
  ['archived', () => import('@components/sidebarLeft/tabs/archivedStickers')]
] as const)('settings, %s sets: pressing a sticker does not send it to the open chat', async(_, load) => {
  const rows = await openSettings((await load()).default);
  const row = rows.find((el) => el.textContent.includes(set.title));
  row!.click();
  await pressSticker();
  expect(sendMessageWithDocument).not.toHaveBeenCalled();
});

async function openPack(panel: HTMLElement, via: string) {
  if(via === 'title') {
    const title = await vi.waitUntil(() => Array.from(panel.querySelectorAll<HTMLElement>('.category-title'))
    .find((el) => el.textContent.includes(set.title)));
    title.click();
  } else {
    const sticker = await vi.waitUntil(() => panel.querySelector<HTMLElement>('.media-sticker-wrapper'));
    const buttons = await openContextMenu(sticker);
    const view = buttons.find((button) => button.text === 'Context.ViewStickerSet')!;
    expect(view.verify!()).toBe(true);
    view.onClick();
  }
  await pressSticker();
}

test.each(['title', 'menu'])('a pack opened by its %s in Add Existing cannot send to the open chat', async(via) => {
  const {default: createStickersDropdown} = await import('@components/popups/createPoll/stickersDropdown');
  const pivot = document.body.appendChild(document.createElement('button'));
  const {emoticonsDropdown, dispose} = createStickersDropdown({pivot, onStickerClick: vi.fn()});
  onTestFinished(dispose);
  await openPack(emoticonsDropdown.getElement(), via);
  expect(sendMessageWithDocument).not.toHaveBeenCalled();
});

test.each(['title', 'menu'])('a pack opened by its %s in the chat panel still sends to that chat', async(via) => {
  const {default: StickersTab} = await import('@components/emoticonsDropdown/tabs/stickers');
  const tab = new StickersTab(rootScope.managers);
  tab.emoticonsDropdown = (await import('@components/emoticonsDropdown')).default;
  tab.init();
  onTestFinished(() => tab.destroy());
  await openPack(tab.container, via);
  expect(sendMessageWithDocument).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({document: doc.id}));
});
