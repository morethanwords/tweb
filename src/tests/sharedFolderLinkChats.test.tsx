// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import type {DialogFilter, ExportedChatlistInvite} from '@layer';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({tab: undefined as any, renderResults: vi.fn(), toastNew: vi.fn()}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({usePromiseCollector: () => ({collect: () => {}})}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({lottieLoader: {loadAnimationFromURLManually: () => new Promise(() => {})}})
}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: () => {}, removeEventListener: () => {}}}));
// * the tab's proxy to the workers, which would start them
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: vi.fn()}}));
vi.mock('@lib/langPack', async() => {
  const {textSpan} = await import('@/tests/helpers/domMocks');
  class IntlElement {
    public element = document.createElement('span');
    public update() {}
    public compareAndUpdate() {}
  }
  return {default: {IntlElement}, i18n: textSpan};
});
vi.mock('@helpers/dom/clickEvent', async() => ({
  attachClickEvent: (await import('@/tests/helpers/domMocks')).attachPlainClickEvent
}));
vi.mock('@components/buttonIcon', () => ({
  default: (className: string) => {
    const button = document.createElement('button');
    button.className = className;
    return button;
  }
}));
vi.mock('@components/section', () => ({default: () => document.createElement('div')}));
vi.mock('@components/sidebarLeft/tabs/inviteLink', () => ({
  InviteLink: class {
    public container = document.createElement('div');
  }
}));
vi.mock('@components/appSelectPeers', () => ({
  default: class {
    public selected = new Set<PeerId>();
    public scrollable = {attachBorderListeners: () => {}, prepend: () => {}};
    public addInitial(peerIds: PeerId[]) {
      peerIds.forEach((peerId) => this.selected.add(peerId));
    }
    public renderResultsFunc = mocks.renderResults;
    public add() {}
    public remove() {}
  }
}));
// * its sticker's player, which would load its engine
vi.mock('@lib/lottie/lottiePlayer', () => ({default: class {}}));
vi.mock('@components/wrappers/folderTitle', () => ({default: () => new Promise(() => {})}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/popups/limit', () => ({default: vi.fn()}));


const FILTER_ID = 4;
const CHANNEL_IDS = [100, 200] as ChatId[];
const CHANNEL_PEER_IDS = CHANNEL_IDS.map((chatId) => chatId.toPeerId(true));
const URL = 'https://t.me/addlist/link';

describe('a shared folder\'s link, its chats saved', () => {
  let dispose: VoidFunction;
  afterEach(() => dispose?.());

  async function openLink(includePeerIds: PeerId[], getPeer: (peerId: PeerId) => any) {
    mocks.renderResults.mockClear();
    const chatlistInvite: ExportedChatlistInvite = {
      _: 'exportedChatlistInvite',
      title: 'Friends',
      url: URL,
      peers: CHANNEL_IDS.map((channel_id) => ({_: 'peerChannel', channel_id}))
    };
    const editExportedInvite = vi.fn(async() => chatlistInvite);
    mocks.tab = {
      payload: {
        filter: {
          _: 'dialogFilterChatlist',
          id: FILTER_ID,
          pFlags: {has_my_invites: true},
          title: {_: 'textWithEntities', text: 'Folder', entities: []},
          includePeerIds
        } as Partial<DialogFilter.dialogFilterChatlist>,
        chatlistInvite
      },
      managers: {
        filtersStorage: {editExportedInvite},
        appPeersManager: {getPeer: async(peerId: PeerId) => getPeer(peerId)}
      },
      container: document.createElement('div'),
      header: document.createElement('div'),
      content: document.createElement('div'),
      middlewareHelper: {get: () => Object.assign(() => true, {onClean: () => {}})},
      listenerSetter: {add: () => () => {}},
      eventListener: {dispatchEvent: vi.fn()},
      close: vi.fn()
    };
    document.body.append(mocks.tab.container);

    // * what the screen's imports reach for in a browser, before they are imported
    stubBrowserGlobals();
    const {default: SharedFolder} = await import('@components/sidebarLeft/tabs/sharedFolder');
    dispose = render(() => <SharedFolder />, document.createElement('div'));
    return {editExportedInvite};
  }

  const makeChannel = (peerId: PeerId) => ({_: 'channel', id: peerId.toChatId(), pFlags: {}});

  it('keeps the name the link has: only its chats go to the server', async() => {
    const {editExportedInvite} = await openLink(CHANNEL_PEER_IDS, makeChannel);
    (mocks.tab.header as HTMLElement).querySelector<HTMLElement>('.btn-confirm')!.click();

    expect(editExportedInvite).toHaveBeenCalledWith(FILTER_ID, URL, CHANNEL_PEER_IDS);
    await vi.waitFor(() => expect(mocks.tab.close).toHaveBeenCalledTimes(1));

    editExportedInvite.mockRejectedValueOnce({type: 'INVITE_SLUG_EXPIRED'});
    const confirmBtn = (mocks.tab.header as HTMLElement).querySelector<HTMLElement>('.btn-confirm')!;
    confirmBtn.removeAttribute('disabled');
    confirmBtn.click();
    await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'SharedFolder.Link.Expired'}));
    expect(mocks.tab.close).toHaveBeenCalledTimes(1);
  });

  it('shows the chats of the folder with one of them not loaded', async() => {
    const notLoaded = (300 as ChatId).toPeerId(true);
    await openLink([notLoaded, ...CHANNEL_PEER_IDS], (peerId) => peerId === notLoaded ? undefined : makeChannel(peerId));

    await vi.waitFor(() => expect(mocks.renderResults).toHaveBeenCalledWith(CHANNEL_PEER_IDS));
  });
});
