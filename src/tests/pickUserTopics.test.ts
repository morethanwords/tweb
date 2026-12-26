// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  selectors: [] as any[]
}));

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/appSelectPeers', async(importOriginal) => {
  const {default: AppSelectPeers} = await importOriginal<typeof import('@components/appSelectPeers')>();
  // * the choice is kept by the real one, only the rows and the loading are left out
  return {default: function(options: any) {
    const container = document.createElement('div'), heightContainer = document.createElement('div');
    container.append(heightContainer);
    options.appendTo.append(container);
    const selector = Object.assign(Object.create(AppSelectPeers.prototype), {
      container,
      heightContainer,
      list: document.createElement('div'),
      selected: new Set(),
      changes: [],
      multiSelect: options.multiSelect,
      multiSelectWasHidden: options.multiSelect === 'hidden',
      onChange: options.onChange,
      press: (peerId: PeerId) => options.onSelect(peerId, true, {isTrusted: true}),
      checkForTriggers: vi.fn(),
      loadFirst: vi.fn(),
      clearInput: vi.fn(),
      destroy: vi.fn()
    });
    mocks.selectors.push(selector);
    // * as the real one does, not before it is constructed
    Promise.resolve().then(() => options.onFirstRender());
    return selector;
  }};
});

import showPickUserPopup from '@components/popups/pickUser';
import PopupElement from '@components/popups/indexTsx';
import apiManagerProxy from '@lib/apiManagerProxy';

const FORUM = (100 as ChatId).toPeerId(true);
const DIRECT_MESSAGES = (200 as ChatId).toPeerId(true);
const PERSON = 42 as PeerId;
const FRIEND = 43 as PeerId;

const managers = {
  appPeersManager: {
    canManageDirectMessages: async(peerId: PeerId) => peerId === DIRECT_MESSAGES,
    isMonoforum: async(peerId: PeerId) => peerId === DIRECT_MESSAGES
  },
  dialogsStorage: {
    getDialogs: async() => ({dialogs: [] as any[], isEnd: true})
  },
  monoforumDialogsStorage: {
    getDialogs: async() => ({dialogs: [] as any[], isEnd: true})
  }
} as any;

const last = () => mocks.selectors[mocks.selectors.length - 1];

async function openList(selector: any, peerId: PeerId) {
  const {length} = mocks.selectors;
  await selector.press(peerId);
  await vi.waitFor(() => expect(mocks.selectors.length).toBe(length + 1));
  await vi.waitFor(() => expect(document.querySelector('.popup-forward .animated-close-icon.state-back')).not.toBeNull());
  return last();
}

function goBack() {
  document.querySelector<HTMLElement>('.popup-forward .popup-close')!.click();
}

beforeEach(() => {
  mocks.selectors.length = 0;
  PopupElement.MANAGERS = managers;
  Object.assign(apiManagerProxy, {
    isForum: (peerId: PeerId) => peerId === FORUM,
    isBotforum: () => false,
    isMonoforum: (peerId: PeerId) => peerId === DIRECT_MESSAGES
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.querySelectorAll('.popup-forward').forEach((popup) => popup.remove());
});

function pick(options: Partial<Parameters<typeof showPickUserPopup>[0]> = {}) {
  const onSelect = vi.fn();
  const handle = showPickUserPopup({peerType: ['dialogs'], useTopics: true, multiSelect: true, managers, onSelect, ...options});
  return {handle, onSelect};
}

test.each([
  ['a topic chosen stays a topic after a look into a channel\'s direct messages', FORUM, 5, DIRECT_MESSAGES, {threadId: 5, monoforumThreadId: undefined}],
  ['a person of a channel\'s direct messages stays one after a look into a forum', DIRECT_MESSAGES, PERSON, FORUM, {threadId: undefined, monoforumThreadId: PERSON}]
])('%s', async(_, peerId, id, other, chosen) => {
  const {handle, onSelect} = pick();
  const chats = last();

  (await openList(chats, peerId)).addBatch([`${peerId}_${id}`]);
  goBack();
  await openList(chats, other);
  goBack();
  await handle.finalize();

  expect(onSelect.mock.calls[0][0]).toMatchObject([{peerId, ...chosen}]);
});

test('a choice of one that was refused does not go along with the next one', async() => {
  const sent: string[][] = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  pick({
    multiSelect: 'hidden',
    onSelect: async(chosen) => {
      sent.push(chosen.map(({key}) => key));
      throw new Error();
    }
  });

  last().addBatch([FRIEND]);
  await vi.waitFor(() => expect(last().getSelected()).toEqual([]));
  last().addBatch([PERSON]);
  await vi.waitFor(() => expect(sent).toEqual([[`${FRIEND}`], [`${PERSON}`]]));
});
