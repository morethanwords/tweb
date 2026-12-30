// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {registerAccountBinder} from '@lib/accounts/bindManagersToAccount';
import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';
import pressKey from '@/tests/helpers/pressKey';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import type {AvatarEditPayload} from '@components/avatarEdit';
import type {InputFile} from '@layer';

const mocks = vi.hoisted(() => ({
  setInnerPeer: vi.fn(),
  addChatUsers: vi.fn(),
  toastError: vi.fn(),
  tab: undefined as any,
  history: [] as unknown[],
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
vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [mocks.tab]
}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    appImManager: {setInnerPeer: mocks.setInnerPeer},
    appSidebarLeft: {removeTabFromHistory: vi.fn()}
  })
}));
vi.mock('@environment/touchSupport', () => ({default: false}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@components/addChatUsers', () => ({default: mocks.addChatUsers}));
vi.mock('@components/popups/channelsTooMuch', () => ({
  handleChannelsTooMuch: (create: () => Promise<unknown>) => create()
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let NewChannel: typeof import('@components/sidebarLeft/tabs/newChannel')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  NewChannel = (await import('@components/sidebarLeft/tabs/newChannel')).default;
}, 120e3);

const inputFile = (name: string): InputFile.inputFile => ({_: 'inputFile', id: 1, parts: 1, name, md5_checksum: ''});

function open(appChatsManager: object, payload: object = {openAfter: false}) {
  mocks.tab = {
    shown: Promise.resolve(),
    payload,
    managers: {appChatsManager},
    container: document.createElement('div'),
    content: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    slider: {getHistory: () => mocks.history},
    close: vi.fn()
  };
  mocks.history = [mocks.tab];
  // the tab's own managers send nothing more once it shows another account
  registerAccountBinder(mocks.tab.managers, {bind: () => ({appChatsManager}), session: () => mocks.tab.managers});
  document.body.append(mocks.tab.content);
  const dispose = render(() => <NewChannel />, mocks.tab.content);
  return () => {
    dispose();
    mocks.tab.middlewareHelper.destroy();
    document.body.replaceChildren();
  };
}

function submit() {
  const name = mocks.tab.content.querySelector('.input-field-input') as HTMLElement;
  name.textContent = 'Channel';
  name.dispatchEvent(new Event('input'));
  simulateClickEvent(mocks.tab.content.querySelector('.btn-corner'));
}

test('a new channel takes a video avatar whole: its picture, its clip and its cover\'s moment', async() => {
  const editPhoto = vi.fn().mockResolvedValue(undefined);
  const close = open({createChannel: vi.fn().mockResolvedValue(5 as ChatId), editPhoto});

  const cover = inputFile('cover.jpg'), clip = inputFile('avatar.mp4');
  mocks.onAvatarChange!({
    file: () => Promise.resolve(cover) as any,
    video: () => Promise.resolve(clip) as any,
    videoStartTs: 1.5
  });
  submit();

  await vi.waitFor(() => expect(editPhoto).toHaveBeenCalled());
  expect(editPhoto).toHaveBeenCalledWith(5, {file: cover, video: clip, videoStartTs: 1.5});
  close();
});

test('a channel created after its screen was left gets its photo, and opens nothing', async() => {
  const created = deferred<ChatId>();
  const editPhoto = vi.fn().mockResolvedValue(undefined);
  const close = open({createChannel: () => created.promise, editPhoto}, {});
  const photo = inputFile('photo.jpg');
  mocks.onAvatarChange!({file: () => Promise.resolve(photo) as any});
  submit();
  mocks.history.pop(); // * at once, while the tab is torn down only after its way out
  created.resolve(5 as ChatId);

  await vi.waitFor(() => expect(editPhoto).toHaveBeenCalledWith(5, expect.objectContaining({file: photo})));
  await pause(0);
  expect(mocks.setInnerPeer).not.toHaveBeenCalled();
  expect(mocks.addChatUsers).not.toHaveBeenCalled();
  close();
});

test('the new channel opens with the keyboard in its name', async() => {
  const close = open({});
  const focus = vi.spyOn(mocks.tab.content.querySelector('.input-field-input'), 'focus');
  await mocks.tab.shown;
  expect(focus).toHaveBeenCalledOnce();
  close();
});

test('Enter in the name of a new channel goes on to its description, but not the Enter of an input method', () => {
  const createChannel = vi.fn();
  const close = open({createChannel});
  const [name, description] = mocks.tab.content.querySelectorAll('.input-field-input') as HTMLElement[];
  const focus = vi.spyOn(description, 'focus');
  const press = (init?: KeyboardEventInit) => pressKey(name, 'Enter', init);

  press();
  expect(focus).not.toHaveBeenCalled(); // * no name yet

  name.textContent = 'Channel';
  name.dispatchEvent(new Event('input'));
  press({isComposing: true});
  press({keyCode: 229});
  expect(focus).not.toHaveBeenCalled();

  expect(press().defaultPrevented).toBe(true);
  expect(focus).toHaveBeenCalledOnce();
  expect(createChannel).not.toHaveBeenCalled();
  close();
});

test.each([
  ['a refusal is said', {type: 'USER_RESTRICTED'}, 1],
  ['the channels limit popup closed without a choice says nothing', undefined, 0]
])('a channel not created: %s, and the button works again', async(_name, error, toasts) => {
  mocks.toastError.mockClear();
  const createChannel = vi.fn().mockRejectedValue(error);
  const close = open({createChannel});
  submit();
  await vi.waitFor(() => expect(createChannel).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(mocks.tab.content.querySelector('.btn-corner').hasAttribute('disabled')).toBe(false));
  expect(mocks.toastError).toHaveBeenCalledTimes(toasts);
  close();
});
