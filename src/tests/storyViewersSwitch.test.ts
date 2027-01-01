// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';

const api = vi.hoisted(() => ({getStoryById: vi.fn(), getStoryViewsList: vi.fn()}));
vi.mock('@lib/rootScope', () => ({default: {
  myId: 1, managers: {appStoriesManager: api}, addEventListener: vi.fn(), removeEventListener: vi.fn()
}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getAppConfig: () => ({})}}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {
  appDialogsManager: {createChatList: () => document.createElement('ul')}
}}));
vi.mock('@stores/premium', () => ({default: () => () => false}));
vi.mock('@stores/premiumFeaturesHidden', () => ({default: () => () => false}));
vi.mock('@stores/serverTime', () => ({getServerTime: () => Date.now() / 1000}));
vi.mock('@components/stories/preview', () => ({wrapStoryMedia: () => ({container: document.createElement('img')})}));
vi.mock('@components/popups/reactedList', () => ({processDialogElementForReaction: async() => {}}));
vi.mock('@components/dialogElement', () => ({
  DialogElement: class {
    container = document.createElement('li');
    constructor({peerId}: {peerId: number}) {
      this.container.dataset.viewer = String(peerId);
    }
  }
}));
vi.mock('@helpers/dom/createContextMenu', () => ({default: () => ({destroy() {}})}));
vi.mock('@components/buttonMenuToggle', () => ({default: vi.fn()}));
vi.mock('@components/blockUser', () => ({}));
vi.mock('@components/wrappers/peerTitle', () => ({}));
vi.mock('@components/popups/deleteContacts', () => ({}));
vi.mock('@components/toast', () => ({}));
vi.mock('@components/connectionStatus', () => ({}));
vi.mock('@components/putPreloader', () => ({PreloaderTsx: () => Object.assign(document.createElement('div'), {className: 'preloader'})}));
vi.mock('@components/inputField', () => import('@/tests/mocks/inputField'));

let dispose: () => void;
vi.mock('@components/popups/indexTsx', () => {
  const part = (props: any) => props.children;
  return {
    default: Object.assign((props: any) => props.children, {
      Header: part, Body: part, CloseButton: () => null, Title: () => null
    }),
    createPopup: (factory: () => any) => {
      dispose = render(factory, document.body);
    }
  };
});

let open: typeof import('@components/popups/storyViewers')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  HTMLElement.prototype.scrollIntoView = vi.fn();
  open = (await import('@components/popups/storyViewers')).default;
}, 60000);

afterEach(() => {
  dispose?.();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const story = (id: number, views_count: number) => ({
  _: 'storyItem' as const, id, expire_date: Date.now() / 1000 + 3600,
  pFlags: {out: true as const, public: true as const}, views: {_: 'storyViews' as const, views_count, pFlags: {}}
});
const page = (...ids: number[]) => ({
  count: ids.length, viewsCount: ids.length, items: ids.map((peerId) => ({_: 'view', peerId, date: 1}))
});
const viewers = () => Array.from(document.querySelectorAll<HTMLElement>('[data-viewer]'), (el) => Number(el.dataset.viewer));
const thumbnails = () => document.querySelectorAll<HTMLElement>('[role=tab]:not([data-value])');

test('another story chosen in the strip has none of the viewers of the one before it while its own are loaded', async() => {
  const stories = [story(7, 2), story(8, 1)];
  api.getStoryById.mockImplementation(async(_peerId, id) => stories.find((item) => item.id === id));
  const loading = deferred<ReturnType<typeof page>>();
  api.getStoryViewsList.mockResolvedValueOnce(page(31, 32)).mockReturnValueOnce(loading.promise);
  const onStoryChange = vi.fn();
  await open({
    peerId: (1 as UserId).toPeerId(), storyId: 7, stories: () => stories as any,
    onStoryChange, onOpenPeer: vi.fn(), onOpenStory: vi.fn(), onOpenMessage: vi.fn()
  });
  await vi.waitFor(() => expect(viewers()).toEqual([31, 32]));
  thumbnails()[1].click();
  await vi.waitFor(() => expect(api.getStoryViewsList).toHaveBeenLastCalledWith(1, 8, expect.anything()));
  expect(onStoryChange).toHaveBeenCalledWith(8);
  expect(thumbnails()[1].getAttribute('aria-selected')).toBe('true');
  expect(viewers()).toEqual([]);
  expect(document.querySelector('.preloader')).not.toBeNull();
  loading.resolve(page(41));
  await vi.waitFor(() => expect(viewers()).toEqual([41]));
  expect(document.querySelector('.preloader')).toBeNull();
});
