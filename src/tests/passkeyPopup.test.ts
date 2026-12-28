// @vitest-environment ./src/tests/domEnv.ts
const mocks = vi.hoisted(() => ({showFeatureDetailsPopup: vi.fn()}));
vi.mock('@components/popups/featureDetails', () => ({default: mocks.showFeatureDetailsPopup}));
vi.mock('@environment/webAuthn', () => ({default: true}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => key}));
vi.mock('@lib/rootScope', () => ({default: {}}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));

import showPasskeyPopup from '@components/popups/passkey';

const buttons = () => mocks.showFeatureDetailsPopup.mock.lastCall![0].buttons.map((button: {text: string}) => button.text);

afterEach(() => {
  vi.clearAllMocks();
});

test('the popup offers to create a passkey', () => {
  showPasskeyPopup();
  expect(buttons()).toContain('Passkey.Create');
});

test('with as many passkeys as the account may have, the popup only tells about them', () => {
  showPasskeyPopup(undefined, true);
  expect(buttons()).toEqual(['OK']);
});
