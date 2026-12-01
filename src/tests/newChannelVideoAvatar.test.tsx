import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import type {AvatarEditPayload} from '@components/avatarEdit';
import type {InputFile} from '@layer';

// The avatar picker hands a video avatar over as its cover picture, its clip and the moment the cover is taken from.
// A new channel, like a group or a channel edited and like one's own profile, is given all three - not the picture
// alone, which made a still avatar of what was picked as a video one.

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  onAvatarChange: undefined as (payload: AvatarEditPayload) => void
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
  useHotReloadGuard: () => ({})
}));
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

test('a new channel takes a video avatar whole: its picture, its clip and its cover\'s moment', async() => {
  const editPhoto = vi.fn().mockResolvedValue(undefined);
  mocks.tab = {
    payload: {openAfter: false},
    managers: {appChatsManager: {createChannel: vi.fn().mockResolvedValue(5 as ChatId), editPhoto}},
    container: document.createElement('div'),
    content: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    close: vi.fn()
  };
  document.body.append(mocks.tab.content);
  const dispose = render(() => <NewChannel />, mocks.tab.content);

  const cover = inputFile('cover.jpg'), clip = inputFile('avatar.mp4');
  mocks.onAvatarChange({
    file: () => Promise.resolve(cover) as any,
    video: () => Promise.resolve(clip) as any,
    videoStartTs: 1.5
  });
  const name = mocks.tab.content.querySelector('.input-field-input') as HTMLElement;
  name.textContent = 'Channel';
  name.dispatchEvent(new Event('input'));
  simulateClickEvent(mocks.tab.content.querySelector('.btn-corner'));

  await vi.waitFor(() => expect(editPhoto).toHaveBeenCalled());
  expect(editPhoto).toHaveBeenCalledWith(5, {file: cover, video: clip, videoStartTs: 1.5});

  dispose();
  mocks.tab.middlewareHelper.destroy();
  document.body.replaceChildren();
});
