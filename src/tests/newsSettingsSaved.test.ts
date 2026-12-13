import showNewsSettings, {NewsSettingsPayload} from '@components/news/settingsTab';
import {setNewsOpen} from '@components/news/openState';

// "Settings saved" is said once the window has gone, where anything was kept: what was kept before it went, or a save the
// server takes after it went (the topics picked, sent a moment later).

let onClose: () => void, payload: NewsSettingsPayload;
const popup = {show: vi.fn(), close: vi.fn()};
vi.mock('@components/sliderPopup', () => ({default: (options: {onClose: () => void}) => {
  onClose = options.onClose;
  return {slider: {createTab: () => ({open: async(given: NewsSettingsPayload) => payload = given})}, ...popup};
}}));
vi.mock('@components/solidJsTabs/scaffoldSolidJSTab', () => ({scaffoldSolidJSTab: () => ({})}));

const open = () => {
  const onSaved = vi.fn();
  showNewsSettings({feedLanguages: new Map(), canTranslateFeed: false, managers: {} as any, onSaved});
  return onSaved;
};

describe('News settings saved', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setNewsOpen(true);
  });
  afterEach(() => vi.useRealTimers());

  test('is said as the window goes, where anything was kept', () => {
    const onSaved = open();
    payload.state.changed = true;
    onClose();
    vi.runAllTimers();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  test('is said for a save taken after the window went, once', () => {
    const onSaved = open();
    onClose();
    vi.runAllTimers();
    expect(onSaved).not.toHaveBeenCalled();
    payload.state.changed = true;
    payload.state.changed = true;
    vi.runAllTimers();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});

describe('News settings', () => {
  test('are not shown once News has gone while they were made ready', async() => {
    popup.show.mockClear();
    popup.close.mockClear();
    setNewsOpen(true);
    const shown = showNewsSettings({feedLanguages: new Map(), canTranslateFeed: false, managers: {} as any, onSaved: vi.fn()});
    setNewsOpen(false);
    await shown;
    expect(popup.show).not.toHaveBeenCalled();
    expect(popup.close).toHaveBeenCalled();
  });
});
