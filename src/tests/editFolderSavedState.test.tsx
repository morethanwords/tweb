import {render} from 'solid-js/web';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';
import pause from '@helpers/schedulers/pause';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import type {MyDialogFilter} from '@lib/storages/filters';

/**
 * The folder screen offers Save while what it shows differs from the folder as it is saved. A folder that changed
 * elsewhere - a link made to it turns it into a shared one - is what is saved then: the screen's edits were told from
 * the folder as it was opened, so it offered Save for nothing; and after a link was made the edits were made to the
 * saved folder itself, so it offered Save for none of them.
 */

const mocks = vi.hoisted(() => ({
  // * the folder name's field: its text, and what it calls as it is typed in
  nameInput: undefined as {input: HTMLElement, value: string, onInput?: VoidFunction},
  listeners: new Map<string, (...args: any[]) => any>(),
  tab: undefined as any,
  collected: undefined as Promise<any>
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
vi.mock('@stores/folderTags', () => ({getFolderTagColor: (): number => undefined, useFolderTagsShown: () => () => false}));
vi.mock('@components/folderTags/folderTagColorSection', () => ({default: (): null => null, getNewFolderTagColor: (): number => undefined}));
vi.mock('@components/sidebarLeft/tabs/editFolderInput', () => ({
  default: class {
    constructor() {
      const element = document.createElement('div') as any;
      const input = document.createElement('div');
      input.textContent = 'Work';
      mocks.nameInput = {input, get value() {
        return input.textContent;
      }};
      element.controls = {inputField: mocks.nameInput};
      element.feedProps = (props: {onInput?: VoidFunction}) => {
        if(props.onInput) mocks.nameInput.onInput = props.onInput;
      };
      return element;
    }
  }
}));
vi.mock('@components/buttonMenuToggle', () => ({default: () => document.createElement('div')}));
vi.mock('@helpers/dom/createContextMenu', () => ({default: () => ({close: () => {}, destroy: () => {}})}));
vi.mock('@components/popups/limit', () => ({default: () => {}}));
vi.mock('@components/sidebarLeft/tabs/editFolderShared', () => ({deleteFolder: async() => {}}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {appDialogsManager: {createChatList: () => document.createElement('ul')}}
}));
vi.mock('@lib/langPack', async() => ({
  default: {format: (key: string) => key, isRTL: () => false, getIsRTL: () => false},
  i18n: (await import('@/tests/helpers/domMocks')).i18nKeySpan
}));

let EditFolder: typeof import('@components/sidebarLeft/tabs/editFolder')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  EditFolder = (await import('@components/sidebarLeft/tabs/editFolder')).default;
}, 60_000);

// * of chats picked one by one, no types of them: what a link can be made to
const folder = makeDialogFilter(5, 4, {
  title: {_: 'textWithEntities', text: 'Work', entities: []},
  include_peers: [inputPeerUser(10)]
});

let dispose: VoidFunction;

async function openFolder() {
  const header = document.createElement('div');
  const container = document.createElement('div');
  mocks.tab = {
    payload: {initFilter: structuredClone(folder), animationData: Promise.resolve(async() => ({}))},
    managers: {
      apiManager: {getLimit: async() => 3},
      filtersStorage: {
        reloadMissingPeerIds: async() => {},
        getExportedInvites: async(): Promise<any[]> => [],
        // * the folder saved as it was sent
        updateDialogFilter: async(sent: MyDialogFilter) => structuredClone(sent),
        // * the link is not what is looked at here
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
    slider: {}
  };
  dispose = render(() => <EditFolder />, document.body);
  await mocks.collected;
  return {
    container,
    offersSave: () => !header.querySelector('.btn-confirm').classList.contains('hide'),
    rename: (title: string) => {
      mocks.nameInput.input.textContent = title;
      mocks.nameInput.onInput();
    },
    changedElsewhere: (fields: Partial<MyDialogFilter>) => mocks.listeners.get('filter_update')({...structuredClone(folder), ...fields})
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

  // * as a link made to it makes it a shared folder
  changedElsewhere({_: 'dialogFilterChatlist', pFlags: {has_my_invites: true}} as any);
  expect(offersSave()).toBe(false);
});

test('edits made after a link was made to the folder offer Save', async() => {
  const {container, offersSave, rename} = await openFolder();
  const createLink = container.querySelector<HTMLElement>('.folder-list-links .btn');
  // * the links are listed, and the button wired, once they are read
  await pause(0);
  createLink.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
  // * the folder is saved before its link is made
  await vi.waitFor(() => expect(createLink.hasAttribute('disabled')).toBe(true));
  await pause(0);
  expect(offersSave()).toBe(false);

  rename('Work and more');
  expect(offersSave()).toBe(true);
});
