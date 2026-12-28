// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const mocks = vi.hoisted(() => ({
  chat: undefined as any,
  collected: undefined as Promise<void> | undefined,
  tab: undefined as any
}));

vi.mock('@components/sidebarRight/tabs/groupPermissions/sharedPermissions', () => ({
  ChatPermissions: class {
    public fields: object[] = [];
    public takeOut() { return {}; }
  },
  createSolidTabState: () => ({
    store: {},
    set: vi.fn(),
    setInitial: vi.fn(),
    setSaved: vi.fn(),
    saveIcon: () => document.createElement('button')
  })
}));
vi.mock('@components/sidebarRight/tabs/groupPermissions/doNotRestrictBoostersSection', () => ({default: vi.fn()}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: (promise: Promise<void>) => mocks.collected = promise})
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({useHotReloadGuard: () => ({})}));
vi.mock('@components/section', () => ({
  default: (props: any) => <section data-name={props.name}>{props.children}</section>
}));
vi.mock('@components/rowTsx', () => {
  const Row = (props: any) => <div>{props.children}</div>;
  Row.Icon = (): any => null;
  Row.Title = (props: any) => <span>{props.children}</span>;
  Row.Subtitle = (props: any) => <span ref={props.ref}>{props.children}</span>;
  return {default: Row};
});
vi.mock('@components/rangeStepsSelector', () => ({
  default: class {
    public container = document.createElement('div');
    public generateSteps() { return [] as unknown[]; }
    public setSteps() {}
  }
}));
vi.mock('@components/dialogElement', () => ({DIALOG_LIST_ELEMENT_TAG: 'A'}));
vi.mock('@components/popups/pickUser', () => ({default: vi.fn()}));
vi.mock('@components/popups/channelsTooMuch', () => ({handleChannelsTooMuch: vi.fn()}));
vi.mock('@components/popups/convertToGigagroup', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/peerTitle', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/wrapDuration', () => ({wrapFormattedDuration: vi.fn()}));
vi.mock('@helpers/formatDuration', async(importOriginal) => ({...await importOriginal<object>(), default: vi.fn()}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: () => mocks.chat}}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@lib/langPack', async() => ({
  default: {format: (key: string) => key},
  i18n: (await import('@/tests/helpers/domMocks')).textSpan,
  join: vi.fn()
}));

import GroupPermissions from '@components/sidebarRight/tabs/groupPermissions/groupPermissions';

registerHotReloadGuard({
  appDialogsManager: {createChatList: () => document.createElement('ul')} as any
});

async function open(chat: object) {
  mocks.chat = {_: 'chat', id: 10, ...chat};
  const middlewareHelper = getMiddleware();
  mocks.tab = {
    payload: {chatId: 10 as ChatId},
    managers: {
      appChatsManager: {isChannel: async() => false},
      appProfileManager: {getChatFull: async() => ({_: 'chatFull'})}
    },
    container: document.createElement('div'),
    header: document.createElement('div'),
    middlewareHelper,
    listenerSetter: new ListenerSetter()
  };
  const root = document.createElement('div');
  const dispose = render(() => <GroupPermissions />, root);
  onTestFinished(() => {
    dispose();
    middlewareHelper.destroy();
  });
  await mocks.collected;
  return Array.from(root.querySelectorAll('section'), (section) => section.dataset.name);
}

// * both turn a basic group into a supergroup, which only its owner may do
describe('the permissions of a basic group', () => {
  test('have slow mode and exceptions for its owner', async() => {
    expect(await open({pFlags: {creator: true}})).toEqual(['ChannelPermissionsHeader', 'Slowmode', 'PrivacyExceptions']);
  });

  test('have neither for its admin', async() => {
    const admin_rights = {_: 'chatAdminRights', pFlags: {ban_users: true}};
    expect(await open({pFlags: {}, admin_rights})).toEqual(['ChannelPermissionsHeader']);
  });
});
