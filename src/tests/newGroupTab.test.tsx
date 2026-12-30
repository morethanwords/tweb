// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import overlayCounter from '@helpers/overlayCounter';
import ListenerSetter from '@helpers/listenerSetter';
import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';
import pressKey from '@/tests/helpers/pressKey';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import type {AvatarEditPayload} from '@components/avatarEdit';
import type {InputFile, MissingInvitee} from '@layer';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  setInnerPeer: vi.fn(),
  handleMissingInvitees: vi.fn(),
  onAvatarChange: undefined as ((payload: AvatarEditPayload) => void) | undefined
}));

vi.mock('@components/avatarEdit', () => ({
  default: class {
    public container = document.createElement('div');
    constructor(onChange: (payload: AvatarEditPayload) => void) {
      mocks.onAvatarChange = onChange;
    }
    public clear() {}
  }
}));
vi.mock('@components/addChatUsers', () => ({handleMissingInvitees: mocks.handleMissingInvitees}));
vi.mock('@environment/touchSupport', () => ({default: false}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/popups/channelsTooMuch', () => ({
  handleChannelsTooMuch: (create: () => Promise<unknown>) => create()
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({appImManager: {setInnerPeer: mocks.setInnerPeer}})
}));

type Created = {chatId: ChatId, missingInvitees: MissingInvitee[]};
const CREATED: Created = {chatId: 5 as ChatId, missingInvitees: []};

let NewGroup: typeof import('@components/sidebarLeft/tabs/newGroup')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  registerHotReloadGuard({appDialogsManager: {
    createChatList: () => document.createElement('ul'),
    addDialogNew: () => ({dom: {lastMessageSpan: document.createElement('span')}})
  }} as any);
  NewGroup = (await import('@components/sidebarLeft/tabs/newGroup')).default;
}, 120e3);

let leave: () => void;
afterEach(() => {
  leave();
  vi.clearAllMocks();
});

function open(title?: string, peerIds: PeerId[] = []) {
  const created = deferred<Created>();
  const createChat = vi.fn(() => created.promise);
  const editPhoto = vi.fn().mockResolvedValue(undefined);
  const onCreate = vi.fn();
  const content = document.createElement('div'), scrollable = document.createElement('div');
  content.append(scrollable);
  const tab = mocks.tab = {
    shown: pause(0),
    payload: {peerIds, title, onCreate},
    managers: {
      appChatsManager: {createChat, editPhoto},
      appUsersManager: {
        getSelf: async() => ({_: 'user', id: 1, first_name: 'Me'}),
        getUser: async(id: UserId) => ({_: 'user', id, pFlags: {}, first_name: 'Ann'})
      }
    },
    container: document.createElement('div'),
    content,
    scrollable,
    title: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    slider: {getHistory: () => history},
    close: vi.fn()
  };
  const history: unknown[] = [tab];
  document.body.append(content);
  const dispose = render(() => <NewGroup />, content);
  leave = () => {
    leave = () => {};
    dispose();
    tab.middlewareHelper.destroy();
    document.body.replaceChildren();
  };

  const name = content.querySelector('.input-field-input') as HTMLElement;
  const press = (init?: KeyboardEventInit) => pressKey(name, 'Enter', init);
  // * the tab is out of the history at once, and torn down only after its way out
  const goBack = () => history.pop();
  return {created, createChat, editPhoto, onCreate, tab, name, press, goBack};
}

describe('a new group', () => {
  test('opens with the keyboard in its name', async() => {
    const {tab, name} = open();
    const focus = vi.spyOn(name, 'focus');
    await tab.shown;
    expect(focus).toHaveBeenCalledOnce();
  });

  test.each([
    ['suggested from its members is replaced by typing', undefined, 'Me & Ann'],
    ['given by the caller is only added to', 'Group', '']
  ])('a name %s', async(_, title, selected) => {
    const {tab, name} = open(title, [2 as PeerId]);
    name.tabIndex = 0; // * jsdom does not focus a contenteditable by itself
    await tab.shown;
    expect(document.activeElement).toBe(name);
    expect(name.textContent).toBe(title ?? selected);
    expect(getSelection()!.toString()).toBe(selected);
  });

  test('a popup opened during the transition keeps the keyboard', async() => {
    const {tab, name} = open();
    const focus = vi.spyOn(name, 'focus');
    overlayCounter.isOverlayActive = true;
    try {
      await tab.shown;
      expect(focus).not.toHaveBeenCalled();
    } finally {
      overlayCounter.isOverlayActive = false;
    }
  });

  test('is opened when it is created', async() => {
    const {created, tab, press} = open('Group');
    press();
    created.resolve(CREATED);
    await vi.waitFor(() => expect(mocks.setInnerPeer).toHaveBeenCalledExactlyOnceWith({peerId: CREATED.chatId.toPeerId(true)}));
    expect(tab.close).toHaveBeenCalledOnce();
  });

  test('created after its screen was left gets its photo, and opens nothing', async() => {
    const {created, editPhoto, onCreate, press, goBack} = open('Group');
    const photo: InputFile.inputFile = {_: 'inputFile', id: 1, parts: 1, name: 'photo.jpg', md5_checksum: ''};
    mocks.onAvatarChange!({file: () => Promise.resolve(photo) as any});
    press();
    goBack();
    created.resolve(CREATED);

    await vi.waitFor(() => expect(editPhoto).toHaveBeenCalledWith(CREATED.chatId, expect.objectContaining({file: photo})));
    await pause(0);
    expect(onCreate).toHaveBeenCalledExactlyOnceWith(CREATED.chatId); // * a discussion group is linked all the same
    expect(mocks.setInnerPeer).not.toHaveBeenCalled();
    expect(mocks.handleMissingInvitees).not.toHaveBeenCalled();
  });
});

describe('Enter in the name of a new group', () => {
  test('creates it, once', () => {
    const {createChat, press} = open('Group');
    press();
    press();
    expect(createChat).toHaveBeenCalledOnce();
  });

  test('creates nothing without a name', () => {
    const {createChat, press} = open();
    press();
    expect(createChat).not.toHaveBeenCalled();
  });

  test.each<[string, KeyboardEventInit]>([
    ['of an input method', {isComposing: true}],
    ['ending the composition in WebKit', {keyCode: 229}],
    ['held down', {repeat: true}]
  ])('%s creates nothing', (_name, init) => {
    const {createChat, press} = open('Group');
    press(init);
    expect(createChat).not.toHaveBeenCalled();
  });
});
