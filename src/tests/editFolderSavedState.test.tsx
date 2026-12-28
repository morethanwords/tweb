// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {InputPeer} from '@layer';
import {render} from 'solid-js/web';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';
import pause from '@helpers/schedulers/pause';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import type {MyDialogFilter} from '@lib/storages/filters';

const mocks = vi.hoisted(() => ({
  nameInput: undefined as {input: HTMLElement, value: string, onInput?: VoidFunction} | undefined,
  listeners: new Map<string, (...args: any[]) => any>(),
  tab: undefined as any,
  collected: undefined as Promise<any> | undefined,
  showLimitPopup: vi.fn()
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {},
    addEventListener: (event: string, callback: (...args: any[]) => any) => mocks.listeners.set(event, callback),
    removeEventListener: (event: string) => mocks.listeners.delete(event)
  }
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: (promise: Promise<any>) => mocks.collected = promise})
}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({HotReloadGuard: {}, lottieLoader: {waitForFirstFrame: async() => {}}, showPremiumPopup: () => {}})
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@stores/appSettings', () => ({useAppSettings: () => [{tabsInSidebar: false}]}));
vi.mock('@stores/folderTags', () => ({getFolderTagColor: (): number | undefined => undefined, useFolderTagsShown: () => () => false}));
vi.mock('@components/folderTags/folderTagColorSection', () => ({default: (): null => null, getNewFolderTagColor: (): number | undefined => undefined}));
vi.mock('@components/sidebarLeft/tabs/editFolderInput', () => ({
  default: class {
    constructor() {
      const element = document.createElement('div') as any;
      const input = document.createElement('div');
      input.textContent = 'Work';
      const nameInput: {input: HTMLElement, value: string, onInput?: VoidFunction} = {input, get value() {
        return input.textContent;
      }};
      mocks.nameInput = nameInput;
      element.controls = {inputField: nameInput};
      element.feedProps = (props: {onInput?: VoidFunction}) => {
        if(props.onInput) nameInput.onInput = props.onInput;
      };
      return element;
    }
  }
}));
vi.mock('@components/buttonMenuToggle', () => ({default: () => document.createElement('div')}));
vi.mock('@helpers/dom/createContextMenu', () => ({default: () => ({close: () => {}, destroy: () => {}})}));
vi.mock('@components/popups/limit', () => ({default: mocks.showLimitPopup}));
vi.mock('@components/sidebarLeft/tabs/editFolderShared', () => ({deleteFolder: async() => {}}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {appDialogsManager: {createChatList: () => document.createElement('ul')}}
}));
vi.mock('@lib/langPack', async() => {
  const {mockI18nElement, textSpan} = await import('@/tests/helpers/domMocks');
  return {
    default: {format: (key: string) => key, isRTL: () => false, getIsRTL: () => false},
    i18n: textSpan,
    _i18n: mockI18nElement
  };
});

let EditFolder: typeof import('@components/sidebarLeft/tabs/editFolder')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  EditFolder = (await import('@components/sidebarLeft/tabs/editFolder')).default;
}, 60_000);

const folder = makeDialogFilter(5, 4, {
  title: {_: 'textWithEntities', text: 'Work', entities: []},
  include_peers: [inputPeerUser(10)]
});

let dispose: VoidFunction;

async function openFolder(initFilter = folder) {
  const header = document.createElement('div');
  const container = document.createElement('div');
  mocks.tab = {
    payload: {initFilter: structuredClone(initFilter), animationData: Promise.resolve(async() => ({}))},
    managers: {
      apiManager: {getLimit: async() => 3},
      filtersStorage: {
        reloadMissingPeerIds: async() => {},
        getExportedInvites: async(): Promise<any[]> => [],
        updateDialogFilter: vi.fn(async(sent: MyDialogFilter) => structuredClone(sent)),
        exportChatlistInvite: () => new Promise(() => {})
      },
      appMessagesManager: {getDialogOnly: async(): Promise<any> => undefined},
      appUsersManager: {getUser: async(): Promise<any> => undefined}
    },
    header,
    container,
    title: document.createElement('div'),
    scrollable: {container: document.createElement('div'), append: (...nodes: Node[]) => container.append(...nodes)},
    listenerSetter: new ListenerSetter(),
    middlewareHelper: getMiddleware(),
    slider: {closeTabIfOpen: () => {}}
  };
  dispose = render(() => <EditFolder />, document.body);
  await mocks.collected;
  return {
    container,
    save: async(): Promise<MyDialogFilter> => {
      header.querySelector('.btn-confirm')!.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
      await pause(0);
      return mocks.tab.managers.filtersStorage.updateDialogFilter.mock.calls[0][0];
    },
    offersSave: () => !header.querySelector('.btn-confirm')!.classList.contains('hide'),
    rename: (title: string) => {
      mocks.nameInput!.input.textContent = title;
      mocks.nameInput!.onInput!();
    },
    changedElsewhere: (fields: Partial<MyDialogFilter>) => mocks.listeners.get('filter_update')!({...structuredClone(folder), ...fields})
  };
}

afterEach(() => {
  dispose?.();
  mocks.tab?.listenerSetter.removeAll();
  mocks.tab?.middlewareHelper.destroy();
  document.body.replaceChildren();
});

test('a folder changed elsewhere, with nothing edited here, offers nothing to save', async() => {
  const {offersSave, changedElsewhere} = await openFolder();
  expect(offersSave()).toBe(false);

  changedElsewhere({_: 'dialogFilterChatlist', pFlags: {has_my_invites: true}} as any);
  expect(offersSave()).toBe(false);
});

test('edits made after a link was made to the folder offer Save', async() => {
  const {container, offersSave, rename} = await openFolder();
  const createLink = container.querySelector<HTMLElement>('.folder-list-links .btn')!;
  await pause(0);
  createLink.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
  await vi.waitFor(() => expect(createLink.hasAttribute('disabled')).toBe(true));
  await pause(0);
  expect(offersSave()).toBe(false);

  rename('Work and more');
  expect(offersSave()).toBe(true);
});

test('a chat of the folder that did not load is in what is saved', async() => {
  const channelId = 7 as ChatId;
  const peerIds = [channelId.toPeerId(true)];
  const inputPeers: InputPeer[] = [{_: 'inputPeerChannel', channel_id: channelId, access_hash: '77'}];
  const {offersSave, rename, save} = await openFolder(makeDialogFilter(5, 4, {
    title: {_: 'textWithEntities', text: 'Work', entities: []},
    includePeerIds: peerIds,
    include_peers: inputPeers,
    excludePeerIds: peerIds,
    exclude_peers: inputPeers
  } as Partial<MyDialogFilter>));
  await pause(0);
  expect(offersSave(), 'with nothing edited').toBe(false);

  rename('Work and more');
  expect(await save()).toMatchObject({includePeerIds: peerIds, include_peers: inputPeers, excludePeerIds: peerIds, exclude_peers: inputPeers});
});

test('too many shared folders is said as such, not as too many links', async() => {
  const {container} = await openFolder();
  mocks.tab.managers.filtersStorage.exportChatlistInvite = () => Promise.reject({type: 'CHATLISTS_TOO_MUCH'});
  await pause(0);
  container.querySelector('.folder-list-links .btn')!.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));

  await vi.waitFor(() => expect(mocks.showLimitPopup).toHaveBeenCalledExactlyOnceWith('chatlistsJoined'));
});
