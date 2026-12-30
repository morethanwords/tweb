// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import '@/tests/helpers/a11yLayer';
import pressKey from '@/tests/helpers/pressKey';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import useStars from '@stores/stars';
import rootScope from '@lib/rootScope';
import Settings from '@components/sidebarLeft/tabs/settings';

vi.mock('@lib/rootScope', async() => {
  const {default: makeStarsRootScope} = await import('@/tests/helpers/starsRootScope');
  const scope = makeStarsRootScope({stars: '50', ton: '0'});
  Object.assign(scope.managers, {
    appAccountManager: {getAuthorizations: async() => ({authorizations: []})},
    appBusinessManager: {getConnectedBot: async() => undefined},
    timeManager: {getServerTime: async() => 1800000000}
  });
  return {default: scope};
});

vi.mock('@lib/apiManagerProxy', () => ({default: {isPremiumPurchaseBlocked: () => false, getAppConfig: () => ({})}}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [{
    container: document.createElement('div'), header: document.createElement('div'), content: document.createElement('div')
  }]
}));
vi.mock('@components/buttonMenuToggle', () => ({default: () => document.createElement('button')}));
vi.mock('@components/inputSearch', () => ({default: class {input = document.createElement('input'); remove() {}}}));
vi.mock('@components/appNavigationController', () => ({default: {removeByType: vi.fn()}}));
vi.mock('@components/transition', () => ({default: () => vi.fn()}));
vi.mock('@components/peerProfile', () => ({renderPeerProfile: () => null}));
vi.mock('@lib/langPack', async(original) => ({...await original<object>(), i18n: (key: string) => key}));
vi.mock('@lib/lottie/lottieLoader', () => ({default: {loadLottieWorkers: vi.fn()}}));
vi.mock('@lib/wallet/release', () => ({isWalletReleased: () => false, isWalletAvailable: () => false}));
vi.mock('@components/askQuestion', () => ({default: vi.fn(), openTelegramFaq: vi.fn()}));
vi.mock('@components/popups/myQrCode', () => ({default: vi.fn()}));
vi.mock('@components/popups/sendGiftPicker', () => ({default: vi.fn()}));
vi.mock('@components/popups/logOut', () => ({default: vi.fn()}));
vi.mock('@helpers/solid/inlinePortal', () => ({default: () => null}));
vi.mock('@components/sidebarLeft/settingsSearchResults', () => ({default: vi.fn()}));

it('keeps My Stars clickable and drops only the amount after spending the last stars', async() => {
  const showStarsPopup = vi.fn();
  registerHotReloadGuard({tabs: new Proxy({} as any, {get: () => ({})}), showStarsPopup});
  const stars = useStars();
  const panel = document.body.appendChild(document.createElement('div'));
  const dispose = render(Settings, panel);
  onTestFinished(() => {
    dispose();
    panel.remove();
  });
  const row = () => Array.from(panel.querySelectorAll('.row-title')).find((el) => el.textContent === 'MenuTelegramStars')?.closest<HTMLElement>('.row');

  await vi.waitFor(() => expect(stars()).toBe(50));
  expect(row()?.querySelector('.row-title-right')?.textContent).toBe('50');
  rootScope.dispatchEvent('stars_balance', {balance: 0, ton: false});
  expect(stars()).toBe(0);
  expect(row()?.querySelector('.row-title')?.textContent).toBe('MenuTelegramStars');
  expect(row()?.querySelector('.row-title-right')).toBeNull();
  expect(row()?.tabIndex).toBe(0);
  pressKey(row()!, 'Enter');
  expect(showStarsPopup).toHaveBeenCalledOnce();
  panel.dir = 'rtl';
  row()!.click();
  expect(showStarsPopup).toHaveBeenCalledTimes(2);
});
