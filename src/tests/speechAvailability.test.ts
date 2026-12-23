const state = vi.hoisted(() => ({
  appConfig: {} as Record<string, unknown> | Promise<unknown>,
  premium: false,
  settings: {autoDownloadNew: {pFlags: {} as {disabled?: true}}},
  listeners: new Map<string, Set<() => void>>()
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    get premium() {
      return state.premium;
    },
    managers: {},
    addEventListener: (event: string, listener: () => void) => {
      if(!state.listeners.has(event)) state.listeners.set(event, new Set());
      state.listeners.get(event).add(listener);
    },
    removeEventListener: (event: string, listener: () => void) => state.listeners.get(event)?.delete(listener)
  }
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getAppConfig: () => state.appConfig}}));
vi.mock('@stores/appSettings', () => ({appSettings: state.settings}));
vi.mock('@lib/dictation/tinyasr/serverCatalog', () => ({
  refreshTinyAsrCatalog: vi.fn(() => Promise.resolve()),
  onTinyAsrCatalogChange: vi.fn(() => () => {})
}));

import {
  canAutoDownloadSpeechModels,
  canAutoUpdateSpeechModels,
  isSpeechToTextAllowed,
  isWifiLikeConnection,
  onSpeechToTextAvailabilityChange
} from '@lib/dictation/speechAvailability';

const setConnection = (connection?: {type?: string, saveData?: boolean}) => {
  Object.defineProperty(navigator, 'connection', {value: connection, configurable: true});
};

describe('speech-to-text availability', () => {
  beforeEach(() => {
    state.appConfig = {};
    state.premium = false;
    state.settings.autoDownloadNew.pFlags = {};
    setConnection(undefined);
  });

  test.each<[unknown, boolean, boolean]>([
    [undefined, false, true],
    ['enabled', false, true],
    ['premium', false, false],
    ['premium', true, true],
    ['disabled', true, false],
    ['', true, false],
    ['ENABLED', true, false]
  ])('speech_to_text %j, Premium %s: allowed %s', (value, premium, allowed) => {
    state.appConfig = value === undefined ? {} : {speech_to_text: value};
    state.premium = premium;
    expect(isSpeechToTextAllowed()).toBe(allowed);
  });

  test('an app config the tab does not have yet counts as no switch: on', () => {
    state.appConfig = new Promise(() => {});
    expect(isSpeechToTextAllowed()).toBe(true);
  });

  test('a model downloads by itself only with automatic media download on and no data saver', () => {
    expect(canAutoDownloadSpeechModels()).toBe(true);
    setConnection({type: 'cellular', saveData: false});
    expect(canAutoDownloadSpeechModels()).toBe(true);
    setConnection({saveData: true});
    expect(canAutoDownloadSpeechModels()).toBe(false);
    setConnection(undefined);
    state.settings.autoDownloadNew.pFlags = {disabled: true};
    expect(canAutoDownloadSpeechModels()).toBe(false);
  });

  test.each<[string | undefined, boolean]>([
    [undefined, true],
    ['wifi', true],
    ['ethernet', true],
    ['unknown', true],
    ['cellular', false],
    ['bluetooth', false],
    ['wimax', false],
    ['other', false],
    ['none', false]
  ])('a connection of type %s is Wi-Fi-like: %s', (type, wifiLike) => {
    setConnection({type});
    expect(isWifiLikeConnection()).toBe(wifiLike);
  });

  test('no connection information at all (most desktop browsers) is Wi-Fi-like', () => {
    expect(isWifiLikeConnection()).toBe(true);
  });

  test('an installed model updates by itself over Wi-Fi-like connections with automatic download allowed', () => {
    setConnection({type: 'wifi'});
    expect(canAutoUpdateSpeechModels()).toBe(true);
    setConnection({type: 'cellular'});
    expect(canAutoUpdateSpeechModels()).toBe(false);
    setConnection({type: 'wifi', saveData: true});
    expect(canAutoUpdateSpeechModels()).toBe(false);
    setConnection({type: 'ethernet'});
    state.settings.autoDownloadNew.pFlags = {disabled: true};
    expect(canAutoUpdateSpeechModels()).toBe(false);
  });

  test('the switch, Premium and an account switch are told to the listeners, until the last one goes', () => {
    const listener = vi.fn();
    const off = onSpeechToTextAvailabilityChange(listener);
    for(const event of ['app_config', 'premium_toggle', 'account_switched']) {
      state.listeners.get(event).forEach((fire) => fire());
    }

    expect(listener).toHaveBeenCalledTimes(3);
    off();
    expect([...state.listeners.values()].every((set) => !set.size)).toBe(true);
  });
});
