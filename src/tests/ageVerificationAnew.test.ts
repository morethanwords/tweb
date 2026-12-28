// @vitest-environment ./src/tests/domEnv.ts
import {popupElement} from '@/tests/mocks/popupElement';

const mocks = vi.hoisted(() => ({
  appState: {} as {ageVerification?: {date: string}},
  openWebApp: vi.fn((_options: {onClose?: () => void, onAgeVerified?: () => void}) => {})
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {
      apiManager: {getAppConfig: async() => ({})},
      appUsersManager: {resolveUserByUsername: async() => ({id: 1})}
    }
  }
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: <T>(managers: T) => managers}));
vi.mock('@lib/langPack', () => ({i18n: (): any => undefined}));
vi.mock('@stores/appState', () => ({
  appState: mocks.appState,
  useAppState: () => [mocks.appState]
}));
vi.mock('@components/buttonTsx', () => ({default: (): any => undefined}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  hotReloadGuard: {appImManager: {openWebApp: mocks.openWebApp}}
}));

import {showAgeVerificationPopup} from '@components/popups/ageVerification';

async function openCheck() {
  mocks.openWebApp.mockClear();
  const onVerify = vi.fn();
  await showAgeVerificationPopup({onVerify});
  await popupElement.footerButton.callback();
  return {onVerify, ...mocks.openWebApp.mock.lastCall![0]};
}

beforeEach(() => {
  mocks.appState.ageVerification = {date: '2026-01-01T00:00:00.000Z'};
});

test('a check passed before does not answer for one closed without passing', async() => {
  const {onVerify, onClose} = await openCheck();
  onClose?.();
  expect(onVerify).not.toHaveBeenCalled();
});

test('a check passed now opens what is hidden at once, whether the app is closed or not', async() => {
  const {onVerify, onAgeVerified} = await openCheck();
  onAgeVerified!();
  expect(onVerify).toHaveBeenCalledOnce();
});
