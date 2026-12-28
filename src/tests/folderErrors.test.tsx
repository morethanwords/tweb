// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {popupElement} from '@/tests/mocks/popupElement';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';
import type {MyDialogFilter} from '@lib/storages/filters';

const mocks = vi.hoisted(() => ({
  showLimitPopup: vi.fn(),
  toastNew: vi.fn(),
  handleChannelsTooMuch: vi.fn(async(getPromise: () => Promise<any>) => getPromise()),
  filtersStorage: {
    joinChatlistInvite: vi.fn(),
    joinChatlistUpdates: vi.fn(),
    leaveChatlist: vi.fn(),
    getLeaveChatlistSuggestions: async(): Promise<any[]> => [],
    updateDialogFilter: vi.fn()
  }
}));

vi.mock('@components/popups/limit', () => ({default: mocks.showLimitPopup}));
vi.mock('@components/popups/channelsTooMuch', () => ({handleChannelsTooMuch: mocks.handleChannelsTooMuch}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/tooltip', () => ({default: vi.fn()}));
vi.mock('@components/tabs', () => ({default: {MenuShell: (): any => null, Menu: (): any => null, MenuTab: (): any => null}}));
vi.mock('@components/wrappers/folderTitle', () => ({default: () => document.createElement('span')}));
vi.mock('@components/sidebarLeft/foldersSidebarContent/folderAnimatedIcon', () => ({default: (): any => null}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: vi.fn()}));
vi.mock('@components/appSelectPeers', () => ({
  default: class {
    public selected = new Set<PeerId>([10 as PeerId]);
    public section = {};
    public scrollable = {attachBorderListeners: () => {}, prepend: () => {}};
    public addInitial() {}
    public renderResultsFunc() {}
  }
}));
vi.mock('@lib/langPack', async() => {
  const {mockI18nElement, textSpan} = await import('@/tests/helpers/domMocks');
  class IntlElement {
    public element = document.createElement('span');
    public update() {}
  }
  return {default: {IntlElement, format: (key: string) => key}, i18n: textSpan, _i18n: mockI18nElement};
});
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/rootScope', () => ({
  default: {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    managers: {
      filtersStorage: mocks.filtersStorage,
      apiManager: {getLimit: async() => 2},
      appPeersManager: {getInputPeerById: async(peerId: number) => ({_: 'inputPeerUser', user_id: peerId, access_hash: '0'})},
      dialogsStorage: {getAnyDialog: async(): Promise<any> => undefined}
    }
  }
}));

let showSharedFolderInvitePopup: typeof import('@components/popups/sharedFolderInvite')['default'];
let useToggleDialogInFilter: typeof import('@components/addToFolderDropdownMenu/hooks')['useToggleDialogInFilter'];
beforeAll(async() => {
  stubBrowserGlobals();
  ({default: showSharedFolderInvitePopup} = await import('@components/popups/sharedFolderInvite'));
  ({useToggleDialogInFilter} = await import('@components/addToFolderDropdownMenu/hooks'));
}, 60_000);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('the popup of a shared folder', () => {
  const chatlistInvite = {_: 'chatlists.chatlistInvite', peers: [], title: {_: 'textWithEntities', text: 'Work', entities: []}} as any;
  const filter = {...makeDialogFilter(5, 4), _: 'dialogFilterChatlist'} as any;

  it.each([
    ['joinChatlistInvite', {chatlistInvite, slug: 'slug'}],
    ['joinChatlistUpdates', {chatlistInvite, filter, updating: true}],
    ['leaveChatlist', {filter, deleting: true}]
  ] as const)('says a refused %s and stays open', async(method, options) => {
    mocks.filtersStorage[method].mockRejectedValueOnce({type: 'INTERNAL'});
    await showSharedFolderInvitePopup(options);
    expect(await popupElement.footerButton.callback()).toBe(false);
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});
  });

  it('joins through the channel limit popup, whose dismissal says nothing', async() => {
    mocks.handleChannelsTooMuch.mockRejectedValueOnce(undefined);
    await showSharedFolderInvitePopup({chatlistInvite, slug: 'slug'});
    expect(await popupElement.footerButton.callback()).toBe(false);
    expect(mocks.handleChannelsTooMuch).toHaveBeenCalledTimes(1);
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });
});

describe('the "Add to folder" menu', () => {
  const toggle = (filter: MyDialogFilter, isInFilter: boolean) => useToggleDialogInFilter({
    dialogs: () => [{_: 'dialog', peerId: 12} as any],
    isInFilter: () => isInFilter,
    onNewDialogs: () => {}
  })(filter);

  it('shows the limit of chats for a full folder, sending nothing', async() => {
    await toggle(makeDialogFilter(5, 4, {
      include_peers: [inputPeerUser(10), inputPeerUser(11)],
      includePeerIds: [10, 11] as PeerId[]
    }), false);
    expect(mocks.showLimitPopup).toHaveBeenCalledExactlyOnceWith('folderPeers');
    expect(mocks.filtersStorage.updateDialogFilter).not.toHaveBeenCalled();
  });

  it('adds the last chat that fits', async() => {
    await toggle(makeDialogFilter(5, 4, {include_peers: [inputPeerUser(10)], includePeerIds: [10] as PeerId[]}), false);
    expect(mocks.filtersStorage.updateDialogFilter).toHaveBeenCalledTimes(1);
    expect(mocks.showLimitPopup).not.toHaveBeenCalled();
  });

  it('says that a folder needs a chat when its last one is taken out', async() => {
    mocks.filtersStorage.updateDialogFilter.mockRejectedValueOnce({type: 'FILTER_INCLUDE_EMPTY'});
    await toggle(makeDialogFilter(5, 4, {include_peers: [inputPeerUser(12)], includePeerIds: [12] as PeerId[]}), true);
    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'EditFolder.Toast.ChooseChat'});
  });
});
