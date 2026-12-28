// @vitest-environment ./src/tests/domEnv.ts
import type {Component} from 'solid-js';
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  collected: undefined as Promise<void> | undefined,
  onStars: undefined as ((stars: number) => void) | undefined,
  tab: undefined as any
}));

vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: (promise: Promise<void>) => mocks.collected = promise})
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {
    appDialogsManager: {
      createChatList: () => document.createElement('ul'),
      addDialogNew: () => ({dom: {
        titleSpan: document.createElement('span'),
        lastMessageSpan: document.createElement('span'),
        listEl: document.createElement('a')
      }})
    }
  }
}));
vi.mock('@components/sidebarRight/tabs/chatInviteLinkShared', () => ({
  ChatInviteLink: class {
    public container = document.createElement('div');
    public setChatInvite() {}
  },
  getImportersLoader: () => ({importersMap: new Map(), load: async() => ({result: [] as PeerId[], isEnd: true})})
}));
vi.mock('@helpers/date', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/date')>(),
  formatFullSentTime: (timestamp: number) => '' + timestamp
}));
vi.mock('@components/dialogElement', () => ({DialogElement: class {}}));
vi.mock('@components/appSelectPeers', () => ({
  default: class {
    public scrollable = {attachBorderListeners: () => {}, prepend: (...nodes: Node[]) => document.body.append(...nodes)};
    constructor({onFirstRender}: {onFirstRender: () => void}) {
      onFirstRender();
    }
  }
}));
vi.mock('@components/stars/starsAmount', () => ({StarsAmount: () => document.createElement('span')}));
vi.mock('@components/usernameRow', () => ({
  default: (props: any) => <div class="fee">{props.subtitle}</div>
}));
vi.mock('@components/popups/makePaid', async() => {
  const {default: InputField} = await import('@components/inputField');
  return {
    InputStarsField: ({onValue}: {onValue: (stars: number) => void}) => {
      mocks.onStars = onValue;
      return new InputField({});
    }
  };
});
vi.mock('@components/popups/payment', () => ({
  InputRightNumber: class {
    public input = document.createElement('input');
    public value = '';
  }
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn(), getChat: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {
  managers: {apiManager: {getServerTimeOffset: async() => 0}},
  addEventListener: vi.fn(),
  removeEventListener: vi.fn()
}}));
vi.mock('@lib/langPack', async() => {
  const {mockI18nElement} = await import('@/tests/helpers/domMocks');
  return {
    default: {format: (key: string) => key},
    i18n: (key: string, args: any[] = []) => {
      const span = document.createElement('span');
      span.append(key, ...args.map((arg) => arg instanceof Node ? arg : ' ' + arg));
      return span;
    },
    _i18n: mockI18nElement,
    join: (elements: any[]) => elements
  };
});

let dispose: VoidFunction;

// what is bought costs more than what is withdrawn brings
const getRates = async() => ({stars_usd_sell_rate_x1000: 2000, stars_usd_withdraw_rate_x1000: 1200});

async function mount(Tab: Component, payload: object, getAppConfig: () => Promise<object> = getRates) {
  const content = document.createElement('div');
  mocks.tab = {
    payload: {chatId: 100 as ChatId, ...payload},
    managers: {
      appChatsManager: {isBroadcast: async() => true, getChat: async() => ({_: 'channel', pFlags: {}})},
      apiManager: {getAppConfig}
    },
    title: document.createElement('div'),
    content,
    scrollable: {container: content, append: (...nodes: Node[]) => content.append(...nodes)},
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    eventListener: {addEventListener: vi.fn(), dispatchEvent: vi.fn()}
  };
  document.body.append(content);
  dispose = render(() => <Tab />, content);
  await mocks.collected;
}

beforeAll(() => {
  stubBrowserGlobals();
});

afterEach(() => {
  dispose();
  mocks.tab.middlewareHelper.destroy();
  document.body.replaceChildren();
});

async function showLink(amount: number, usage: number, getAppConfig?: () => Promise<object>) {
  const {default: Tab} = await import('@components/sidebarRight/tabs/chatInviteLink');
  await mount(Tab, {
    chatInvite: {
      _: 'chatInviteExported',
      link: 'https://t.me/+x',
      admin_id: 1 as UserId,
      date: 1,
      subscription_pricing: {_: 'starsSubscriptionPricing', period: 2592000, amount},
      usage
    }
  }, getAppConfig);
  return document.querySelector('.fee')!.textContent;
}

describe('the income of a paid invite link is told by the rate Stars are withdrawn at', () => {
  test('on the screen of the link', async() => {
    expect(await showLink(500, 3)).toContain('$18.00');
  }, 60_000);

  test('to half a cent', async() => {
    expect(await showLink(45, 1, async() => ({stars_usd_withdraw_rate_x1000: 1100}))).toContain('$0.50');
  }, 60_000);

  test('and the screen of the link is whole without the rate', async() => {
    expect(await showLink(500, 3, () => Promise.reject({type: 'INTERNAL'}))).toBe('');
  }, 60_000);

  test('as the price is typed', async() => {
    const {default: Tab} = await import('@components/sidebarRight/tabs/editChatInviteLink');
    await mount(Tab, {});
    mocks.onStars!(500);
    expect(document.querySelector('.input-field-right-label')!.textContent).toContain('$6.00');
  }, 60_000);
});
