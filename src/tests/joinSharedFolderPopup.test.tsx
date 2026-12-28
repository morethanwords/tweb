// @vitest-environment ./src/tests/domEnv.ts
import {popupElement} from '@/tests/mocks/popupElement';
import '@helpers/peerIdPolyfill';
import type {ChatlistsChatlistInvite} from '@layer';
import apiError from '@/tests/helpers/apiError';
import showSharedFolderInvitePopup from '@components/popups/sharedFolderInvite';

const mocks = vi.hoisted(() => ({
  joinChatlistInvite: vi.fn(),
  dispatchEventSingle: vi.fn(),
  showLimitPopup: vi.fn()
}));

vi.mock('@lib/rootScope', () => ({default: {
  managers: {filtersStorage: {joinChatlistInvite: mocks.joinChatlistInvite}},
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  dispatchEventSingle: mocks.dispatchEventSingle
}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@components/tabs', () => {
  const Box = () => document.createElement('div');
  return {default: {MenuShell: Box, Menu: Box, MenuTab: Box}};
});
vi.mock('@components/popups/limit', () => ({default: mocks.showLimitPopup}));
vi.mock('@components/wrappers/folderTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: () => document.createDocumentFragment()}));
vi.mock('@lib/langPack', async() => {
  const {textSpan} = await import('@/tests/helpers/domMocks');
  class IntlElement {
    public element = document.createElement('span');
    public update() {}
  }
  return {default: {IntlElement}, i18n: textSpan, _i18n: () => {}};
});
vi.mock('@helpers/dom/clickEvent', async() => ({
  attachClickEvent: (await import('@/tests/helpers/domMocks')).attachPlainClickEvent
}));
vi.mock('@components/appSelectPeers', () => ({
  default: class {
    public selected = new Set<PeerId>();
    public section = {};
    public scrollable = {attachBorderListeners: () => {}, prepend: () => {}};
    public addInitial(peerIds: PeerId[]) {
      peerIds.forEach((peerId) => this.selected.add(peerId));
    }
    public renderResultsFunc() {}
  }
}));

const CHANNEL_ID = 100 as ChatId;

async function pressAdd() {
  await showSharedFolderInvitePopup({
    slug: 'slug',
    chatlistInvite: {
      _: 'chatlists.chatlistInvite',
      title: {_: 'textWithEntities', text: 'Friends', entities: []},
      peers: [{_: 'peerChannel', channel_id: CHANNEL_ID}],
      chats: [],
      users: []
    } as Partial<ChatlistsChatlistInvite> as ChatlistsChatlistInvite
  });
  await popupElement.footerButton.callback();
}

describe('a folder added by its link', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('is opened in the tab it was added in', async() => {
    mocks.joinChatlistInvite.mockResolvedValue(9);
    await pressAdd();

    expect(mocks.joinChatlistInvite).toHaveBeenCalledWith('slug', [CHANNEL_ID.toPeerId(true)]);
    expect(mocks.dispatchEventSingle.mock.calls).toEqual([['filter_joined', {id: 9}]]);
  });

  test('is not opened when there is no room for one more', async() => {
    mocks.joinChatlistInvite.mockRejectedValue(apiError('DIALOG_FILTERS_TOO_MUCH'));
    await pressAdd();

    expect(mocks.showLimitPopup).toHaveBeenCalledWith('folders');
    expect(mocks.dispatchEventSingle).not.toHaveBeenCalled();
  });
});
