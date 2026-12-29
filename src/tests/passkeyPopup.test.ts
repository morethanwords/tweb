// @vitest-environment ./src/tests/domEnv.ts
const mocks = vi.hoisted(() => ({showFeatureDetailsPopup: vi.fn(), highlightSettingsEntry: vi.fn(), AppPasskeysTab: {}}));
vi.mock('@components/popups/featureDetails', () => ({default: mocks.showFeatureDetailsPopup}));
vi.mock('@environment/webAuthn', () => ({default: true}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => key}));
vi.mock('@lib/rootScope', () => ({default: {}}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: any) => managers}));

vi.mock('@lib/settingsSearch/highlight', () => ({highlightSettingsEntry: mocks.highlightSettingsEntry}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {tabs: {AppPasskeysTab: mocks.AppPasskeysTab}}}));

import {createStore} from 'solid-js/store';
import type {Passkey} from '@layer';
import showPasskeyPopup, {openPasskeys} from '@components/popups/passkey';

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

// * tdesktop's `ShowPasskeys` (deep_links_settings.cpp)
describe('the link to the passkeys', () => {
  const PASSKEY = {_: 'passkey', id: '1', name: 'Mac', date: 1} as Passkey;

  function open(list: Passkey[], highlightCreate?: boolean) {
    const tab = {open: vi.fn().mockResolvedValue(undefined)};
    const slider = {createTab: vi.fn(() => tab)};
    const store = createStore(list);
    return {tab, slider, store, opened: openPasskeys(slider as any, store, highlightCreate)};
  }

  test('opens their screen, and points at the button that creates one when it asks to', async() => {
    const {tab, slider, store: [passkeys, setPasskeys], opened} = open([PASSKEY]);
    await opened;
    expect(slider.createTab).toHaveBeenCalledWith(mocks.AppPasskeysTab);
    expect(tab.open).toHaveBeenCalledWith({passkeys, setPasskeys});
    expect(mocks.showFeatureDetailsPopup).not.toHaveBeenCalled();
    expect(mocks.highlightSettingsEntry).not.toHaveBeenCalled();

    const create = open([PASSKEY], true);
    await create.opened;
    expect(mocks.highlightSettingsEntry).toHaveBeenCalledWith(create.tab, 'Privacy.Passkey.Create');
  });

  test('with none yet offers to create one', async() => {
    const {slider, opened} = open([]);
    await opened;
    expect(buttons()).toContain('Passkey.Create');
    expect(slider.createTab).not.toHaveBeenCalled();
  });
});
