import '@helpers/peerIdPolyfill';
import EventListenerBase from '@helpers/eventListenerBase';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import showPeerProfilePopup from '@components/popups/peerProfile';

const close = vi.hoisted(() => vi.fn());
vi.mock('@components/sliderPopup', () => ({default: () => ({slider: {}, show: () => {}, close})}));
vi.mock('@components/sidebarRight/tabs/sharedMediaTab', () => ({default: {open: async() => {}}}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers}));

test('a profile in a popup goes once a bot\'s app is opened under it, where it could not be used', async() => {
  const appImManager = new EventListenerBase<{web_app_opened: () => void}>();
  registerHotReloadGuard({appImManager} as any);
  await showPeerProfilePopup({peerId: (7 as UserId).toPeerId(false)});
  expect(close).not.toHaveBeenCalled();

  appImManager.dispatchEvent('web_app_opened');
  expect(close).toHaveBeenCalledTimes(1);
});
