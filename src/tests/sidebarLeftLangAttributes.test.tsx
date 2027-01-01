// @vitest-environment ./src/tests/domEnv.ts
import {createSignal} from 'solid-js';
import {render} from 'solid-js/web';
import I18n, {i18n} from '@lib/langPack';
import {SolidJSHotReloadGuardContext} from '@lib/solidjs/hotReloadGuard';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';
import lang from '@/lang';
import pickKeys from '@helpers/object/pickKeys';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  collapsed: undefined as unknown as () => boolean,
  setCollapsed: undefined as unknown as (value: boolean) => void,
  reviews: undefined as unknown as () => any[],
  setReviews: undefined as unknown as (value: any[]) => void
}));

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/passcodeLock/passcodeLockScreenController', () => ({default: {lock: vi.fn()}}));
vi.mock('@components/tooltip', () => ({default: () => ({close: vi.fn()})}));
vi.mock('@helpers/dom/createFolderContextMenu', () => ({
  default: () => ({destroy: vi.fn(), openSettingsForFilter: vi.fn()})
}));
vi.mock('@components/chat/bubbles/chatBackground', () => ({
  default: {onActiveGradientRendererChange: () => () => {}}
}));
vi.mock('@stores/folders', () => ({
  default: () => ({
    selectedFolderId: () => 0,
    onClick: () => async() => true,
    folderItems: [] as any[],
    getFolderIndex: () => 0
  })
}));
vi.mock('@stores/foldersSidebar', () => ({
  default: () => [() => true, vi.fn()],
  useIsSidebarCollapsed: () => [() => mocks.collapsed?.() ?? false, (value: boolean) => mocks.setCollapsed?.(value)],
  useHasOpenLeftTabs: () => [() => false, vi.fn()]
}));
vi.mock('@stores/chatAutomation', () => ({
  default: () => () => mocks.reviews?.() ?? []
}));
vi.mock('@components/peerTitleTsx', () => ({
  PeerTitleTsx: () => document.createElement('span')
}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/sidebarLeft/appSuggestion', () => ({
  default: () => ({available: () => false, component: (): null => null})
}));
vi.mock('@components/sidebarLeft/birthdaySuggestions', () => ({
  default: () => ({
    contacts: {available: () => false, component: (): null => null},
    setup: {available: () => false, component: (): null => null}
  })
}));
vi.mock('@components/sidebarLeft/emailSetupSuggestion', () => ({default: () => {}}));
vi.mock('@components/sidebarLeft/frozenSuggestion', () => ({
  default: () => ({available: () => false, component: (): null => null})
}));
vi.mock('@components/sidebarLeft/notificationsSuggestion', () => ({
  default: () => ({available: () => false, component: (): null => null})
}));
vi.mock('@components/sidebarLeft/passkeySetupSuggestion', () => ({
  default: () => ({available: () => false, component: (): null => null})
}));

import createLockButton from '@components/sidebarLeft/lockButton';
import FolderItem from '@components/sidebarLeft/foldersSidebarContent/folderItem';
import {FoldersSidebarContent} from '@components/sidebarLeft/foldersSidebarContent';
import {PendingSuggestion} from '@components/sidebarLeft/pendingSuggestionItem';
import {renderPendingSuggestion} from '@components/sidebarLeft/pendingSuggestion';

const EN = pickKeys(lang, [
  'PasscodeLock.TapToLock',
  'MultiAccount.More',
  'Filters',
  'Close',
  'ChatAutomation.ConnectionReview.Title',
  'ChatList.Filter.Include.AddChat'
]);

const KY = {
  'PasscodeLock.TapToLock': 'Кулпулоо үчүн басыңыз',
  'MultiAccount.More': 'Дагы',
  'Filters': 'Папкалар',
  'Close': 'Жабуу',
  'ChatAutomation.ConnectionReview.Title': 'Туташууну ырастоо',
  'ChatList.Filter.Include.AddChat': 'Чаттарды кошуу'
};

const AR = {
  'PasscodeLock.TapToLock': 'انقر للقفل',
  'MultiAccount.More': 'المزيد',
  'Filters': 'المجلدات',
  'Close': 'إغلاق',
  'ChatAutomation.ConnectionReview.Title': 'تأكيد الاتصال',
  'ChatList.Filter.Include.AddChat': 'إضافة محادثات'
};

describe('persistent left-sidebar localized aria-labels', () => {
  beforeAll(() => {
    stubComponentGlobals();
  });

  afterEach(() => {
    document.body.replaceChildren();
    document.body.classList.remove('has-pending-suggestion');
    I18n.forceRTL(undefined);
    I18n.applyDirection('en');
    vi.restoreAllMocks();
  });

  test('createLockButton updates aria-label on live switch and after detached -> switch -> reattach', async() => {
    await applyCachedLangPack('en', EN);

    const lockButton = createLockButton();
    document.body.append(lockButton.element);
    expect(lockButton.element.getAttribute('aria-label')).toBe(EN['PasscodeLock.TapToLock']);

    await applyCachedLangPack('ky', KY);
    expect(lockButton.element.getAttribute('aria-label')).toBe(KY['PasscodeLock.TapToLock']);

    lockButton.element.remove();
    await applyCachedLangPack('ar', AR, {rtl: true});
    // Detached element is refreshed on reattach before insertion into the header.
    lockButton.update();
    document.body.append(lockButton.element);
    expect(lockButton.element.getAttribute('aria-label')).toBe(AR['PasscodeLock.TapToLock']);

    await applyCachedLangPack('en', EN);
    expect(lockButton.element.getAttribute('aria-label')).toBe(EN['PasscodeLock.TapToLock']);

    lockButton.dispose();
  });

  test('FolderItem and FoldersSidebarContent More & Filters buttons update aria-label on live switch', async() => {
    await applyCachedLangPack('en', EN);

    const host = document.createElement('div');
    document.body.append(host);

    const [explicitLabel, setExplicitLabel] = createSignal<string | undefined>(undefined);
    const guardValue = {
      rootScope: {managers: {}},
      appSidebarLeft: {
        createToolsMenu: vi.fn(),
        hasSomethingOpenInside: () => false,
        closeEverythingInside: vi.fn(),
        getTab: (): undefined => undefined,
        closeTabsBefore: (cb: () => void) => cb(),
        createTab: () => ({open: () => Promise.resolve()})
      },
      appDialogsManager: {},
      AppChatFoldersTab: {getInitArgs: () => ({})},
      AppEditFolderTab: {},
      wrapFolderTitle: () => document.createDocumentFragment(),
      i18n
    } as any;

    const dispose = render(() => (
      <SolidJSHotReloadGuardContext.Provider value={guardValue}>
        <FoldersSidebarContent allNotificationsCount={() => 0} />
        <FolderItem
          class="test-standalone-folder-item"
          icon="equalizer"
          ariaLabel="Filters"
          aria-label={explicitLabel()}
        />
      </SolidJSHotReloadGuardContext.Provider>
    ), host);

    const moreBtn = host.querySelector('.folders-sidebar__menu-button.is-first')!;
    const filtersBtn = host.querySelector('.folders-sidebar__menu-button.is-last')!;
    const standalone = host.querySelector('.test-standalone-folder-item')!;

    expect(moreBtn.getAttribute('aria-label')).toBe(EN['MultiAccount.More']);
    expect(filtersBtn.getAttribute('aria-label')).toBe(EN['Filters']);
    expect(standalone.getAttribute('aria-label')).toBe(EN['Filters']);

    await applyCachedLangPack('ky', KY);
    expect(moreBtn.getAttribute('aria-label')).toBe(KY['MultiAccount.More']);
    expect(filtersBtn.getAttribute('aria-label')).toBe(KY['Filters']);
    expect(standalone.getAttribute('aria-label')).toBe(KY['Filters']);

    setExplicitLabel('Custom');
    expect(standalone.getAttribute('aria-label')).toBe('Custom');

    await applyCachedLangPack('ar', AR, {rtl: true});
    expect(moreBtn.getAttribute('aria-label')).toBe(AR['MultiAccount.More']);
    expect(filtersBtn.getAttribute('aria-label')).toBe(AR['Filters']);
    expect(standalone.getAttribute('aria-label')).toBe('Custom');

    setExplicitLabel(undefined);
    expect(standalone.getAttribute('aria-label')).toBe(AR['Filters']);

    dispose();
  });

  test('PendingSuggestion close button and collapsed connection-review button update aria-label on live switch', async() => {
    await applyCachedLangPack('en', EN);

    const [collapsed, setCollapsed] = createSignal(true);
    const [reviews, setReviews] = createSignal([{botId: 1 as BotId, device: 'Web', location: 'Earth'}]);
    mocks.collapsed = collapsed;
    mocks.setCollapsed = setCollapsed;
    mocks.reviews = reviews;
    mocks.setReviews = setReviews;

    const suggestionHost = document.createElement('div');
    const reviewHost = document.createElement('div');
    document.body.append(suggestionHost, reviewHost);

    const disposeSuggestion = render(() => (
      <PendingSuggestion closable={() => {}}><span>Suggestion</span></PendingSuggestion>
    ), suggestionHost);
    renderPendingSuggestion(reviewHost);

    const closeBtn = suggestionHost.querySelector('button')!;
    const reviewBtn = reviewHost.querySelector('button')!;
    expect(closeBtn.getAttribute('aria-label')).toBe(EN['Close']);
    expect(reviewBtn.getAttribute('aria-label')).toBe(EN['ChatAutomation.ConnectionReview.Title']);

    await applyCachedLangPack('ky', KY);
    expect(closeBtn.getAttribute('aria-label')).toBe(KY['Close']);
    expect(reviewBtn.getAttribute('aria-label')).toBe(KY['ChatAutomation.ConnectionReview.Title']);

    await applyCachedLangPack('ar', AR, {rtl: true});
    expect(closeBtn.getAttribute('aria-label')).toBe(AR['Close']);
    expect(reviewBtn.getAttribute('aria-label')).toBe(AR['ChatAutomation.ConnectionReview.Title']);

    setReviews([]);
    disposeSuggestion();
  });
});
