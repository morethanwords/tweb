// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import {createSignal} from 'solid-js';
import Notifications from '@components/sidebarLeft/tabs/notifications';

const managers = vi.hoisted(() => ({
  appNotificationsManager: {
    getNotifySettings: async() => ({_: 'peerNotifySettings', show_previews: true}),
    isMuted: async() => false,
    getNotifyExceptions: async() => [],
    getReactionsNotifySettings: async() => ({_: 'reactionsNotifySettings', show_previews: true}),
    getContactSignUpNotification: async() => true
  }
}));

vi.mock('@environment/notificationSupport', () => ({default: true}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/rootScope', () => ({default: Object.assign(new EventTarget(), {managers})}));
vi.mock('@lib/langPack', async(importOriginal) => (await import('@/tests/mocks/langPack')).langPackWithKeys(importOriginal));
const [hasMultipleAccounts, setHasMultipleAccounts] = createSignal(false);
vi.mock('@lib/solidjs/hotReloadGuard', () => ({useHotReloadGuard: () => ({uiNotificationsManager: {hasMultipleAccounts}})}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [{managers}]}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/popups/ringtones', () => ({
  default: vi.fn(),
  createSavedRingtones: () => (): undefined => undefined,
  wrapNotificationSoundName: (): undefined => undefined
}));
vi.mock('@components/rangeSettingSelector', () => ({default: (): null => null}));
vi.mock('@components/buttonTsx', () => ({default: (): null => null}));
vi.mock('@components/section', async(importOriginal) => {
  const {default: Section} = await importOriginal<typeof import('@components/section')>();
  return {default: (props: any) => <Section {...props} data-name={props.name} />};
});
vi.mock('@components/rowTsx', () => {
  const Row: any = (props: any) => <div class="row" onClick={() => typeof(props.clickable) === 'function' && props.clickable()}>{props.children}</div>;
  Row.Title = Row.Subtitle = Row.CheckboxFieldToggle = (props: any) => <span>{props.children}</span>;
  return {default: Row};
});
vi.mock('@components/checkboxFieldTsx', () => ({
  default: (props: any) => <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.currentTarget.checked)} />
}));
vi.mock('@stores/appSettings', () => ({
  useAppSettings: () => [{notifications: {}, notifyAllAccounts: true}, vi.fn()]
}));

describe('the account switch in the notifications tab', () => {
  function open(permission: NotificationPermission) {
    vi.stubGlobal('Notification', {permission});
    const container = document.body.appendChild(document.createElement('div'));
    const dispose = render(() => <Notifications />, container);
    onTestFinished(() => {
      dispose();
      container.remove();
    });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    setHasMultipleAccounts(false);
  });

  test.each([
    [1, 'granted', null],
    [2, 'granted', 'MultiAccount.ShowNotificationsFromCaption'],
    [1, 'denied', 'Notifications.Default'],
    [2, 'denied', 'Notifications.Default']
  ] as const)('offer All Accounts only for multiple accounts (%i signed in, permission %s)', (count, permission, caption) => {
    setHasMultipleAccounts(count === 2);
    open(permission);

    const section = document.querySelector('[data-name="Notifications.Web"]')!;
    expect(section.querySelector('[data-key="Notifications.Offline"]')).not.toBeNull();
    expect({
      allAccounts: !!section.querySelector('[data-key="MultiAccount.AllAccounts"]'),
      caption: section.querySelector('.sidebar-left-section-caption [data-key]')?.getAttribute('data-key') ?? null
    }).toEqual({allAccounts: count === 2, caption});
  });

  test('update the open tab when the number of accounts changes', () => {
    open('default');
    const row = () => document.querySelector('[data-key="MultiAccount.AllAccounts"]');
    expect(row()).toBeNull();
    setHasMultipleAccounts(true);
    expect(row()).not.toBeNull();
    setHasMultipleAccounts(false);
    expect(row()).toBeNull();
  });
});
