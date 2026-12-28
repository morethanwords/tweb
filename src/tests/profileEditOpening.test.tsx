// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type SidebarSlider from '@components/slider';
import type {SliderSuperTab as SliderSuperTabType} from '@components/slider';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';

vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getChat: vi.fn(), isForum: () => false}}));
vi.mock('@components/appSearchSuper', () => ({
  default: class {
    public container = document.createElement('div');
    public nav = document.createElement('div');
    public mediaTabs: object[] = [];
  },
  isCounterDrivenMediaTab: () => false
}));
vi.mock('@components/peerProfile', () => ({getPeerProfileTitleKey: vi.fn(), renderPeerProfile: vi.fn()}));
vi.mock('@components/stories/profileList', () => ({profileStoriesButtonMenu: (): object[] => []}));
vi.mock('@components/stargifts/profileList', () => ({profileStarGiftsButtonMenu: (): object[] => []}));
vi.mock('@components/addChatUsers', () => ({default: vi.fn()}));

let SharedMedia: typeof import('@components/sidebarRight/tabs/sharedMedia')['default'];
let SliderSuperTab: typeof import('@components/slider')['SliderSuperTab'];
let makeQuietSidebarSlider: typeof import('@/tests/helpers/sidebarSlider')['makeQuietSidebarSlider'];
let renderSolidJSTab: typeof import('@components/solidJsTabs/scaffoldSolidJSTab')['renderSolidJSTab'];
let answer: ReturnType<typeof deferred<void>>;

// the profile's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  SharedMedia = (await import('@components/sidebarRight/tabs/sharedMedia')).default;
  ({SliderSuperTab} = await import('@components/slider'));
  ({makeQuietSidebarSlider} = await import('@/tests/helpers/sidebarSlider'));
  ({renderSolidJSTab} = await import('@components/solidJsTabs/scaffoldSolidJSTab'));
  const {registerHotReloadGuard} = await import('@lib/solidjs/hotReloadGuardProvider');
  registerHotReloadGuard({
    apiManagerProxy: {},
    appImManager: {},
    tabs: {
      // the screen is set up once the server gives the chat
      AppEditChatTab: class extends SliderSuperTab {
        public init() {
          return answer.promise;
        }
      },
      AppEditTopicTab: class extends SliderSuperTab {},
      AppEditBotTab: class extends SliderSuperTab {},
      AppEditContactTab: class extends SliderSuperTab {}
    }
  } as any);
}, 120e3);

let slider: SidebarSlider;
let history: (number | SliderSuperTabType)[];
let profile: SliderSuperTabType;
let editBtn: HTMLElement;
let dispose: VoidFunction;

beforeEach(async() => {
  answer = deferred();
  slider = makeQuietSidebarSlider({managers: {}});
  history = slider.getHistory();
  profile = Object.assign(slider.createTab(SliderSuperTab), {peerId: (300 as ChatId).toPeerId(true)});
  history.push(profile);
  const rendered = renderSolidJSTab(SharedMedia, profile, document.createElement('div'));
  dispose = rendered.dispose;
  await rendered.ready;
  editBtn = profile.header.querySelector<HTMLElement>('.transition-item > .btn-icon')!;
});

afterEach(() => {
  dispose?.();
  profile.listenerSetter.removeAll();
  profile.middlewareHelper.destroy();
});

const finishOpening = async() => {
  answer.resolve();
  await pause(0);
};

test('Edit opens over the profile it was pressed in', async() => {
  simulateClickEvent(editBtn);
  await finishOpening();
  expect(history.length).toBe(2);
  expect(history[0] === profile).toBe(true);
});

test.each<[string, () => void]>([
  ['the profile is closed', () => history.pop()],
  ['the profile of another chat takes its place', () => history[0] = slider.createTab(SliderSuperTab)]
])('Edit does not open when %s before it is ready', async(_, leave) => {
  simulateClickEvent(editBtn);
  leave();
  const length = history.length;
  await finishOpening();
  expect(history.length).toBe(length);
});

test('Edit pressed twice opens once', async() => {
  simulateClickEvent(editBtn);
  simulateClickEvent(editBtn);
  await finishOpening();
  expect(history.length).toBe(2);
});
