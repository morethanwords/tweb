// @vitest-environment ./src/tests/domEnv.ts
import {beforeAll, describe, expect, test, vi} from 'vitest';
import {createMemo, createRoot, createSignal} from 'solid-js';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {isOnDeviceSpeechAvailable} from '@lib/dictation/speechAvailability';
import {getSettingsSearchSuggestions, searchSettings} from '@lib/settingsSearch';
import {isSectionAvailable, openSectionTab} from '@lib/settingsSearch/openers';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import type SidebarSlider from '@components/slider';

const availability = vi.hoisted(() => ({listeners: new Set<() => void>()}));
vi.mock('@lib/dictation/speechAvailability', () => ({
  isOnDeviceSpeechAvailable: vi.fn(() => true),
  onSpeechToTextAvailabilityChange: (listener: () => void) => {
    availability.listeners.add(listener);
    return () => availability.listeners.delete(listener);
  }
}));

const SECTION = 'AppSpeechToTextTab';

beforeAll(async() => {
  installLocalStrings();
  isSectionAvailable(SECTION);
  await vi.waitFor(() => expect(isSectionAvailable(SECTION)).toBe(true));
});

const found = (query: string) => searchSettings(query).map((item) => item.sectionId);

test('All Accounts needs a second account in both search results and recents', () => {
  const [hasMultipleAccounts, setHasMultipleAccounts] = createSignal(false);
  registerHotReloadGuard({uiNotificationsManager: {hasMultipleAccounts} as any});
  const id = 'AppNotificationsTab:MultiAccount.AllAccounts';
  const results = createMemo(() => searchSettings('All Accounts').map((item) => item.id));
  expect(results()).not.toContain(id);
  expect(getSettingsSearchSuggestions([id])).toEqual([]);

  setHasMultipleAccounts(true);
  expect(results()).toContain(id);
  expect(getSettingsSearchSuggestions([id])).toHaveLength(1);
});

describe('Transcription in the settings search', () => {
  test('there while speech is recognised on this device: its screen and its rows', () => {
    vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(true);
    expect(found('Transcription')).toContain(SECTION);
    expect(found('Auto-Detect')).toContain(SECTION);
    expect(getSettingsSearchSuggestions(['section:' + SECTION]).map((item) => item.sectionId)).toEqual([SECTION]);
  });

  test('gone while it is not, from the results and the recent ones, and the search does not open it', async() => {
    vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false);
    expect(found('Transcription')).not.toContain(SECTION);
    expect(found('Auto-Detect')).not.toContain(SECTION);
    expect(getSettingsSearchSuggestions(['section:' + SECTION])).toEqual([]);

    const createTab = vi.fn();
    const slider = {createTab} as unknown as SidebarSlider;
    expect(await openSectionTab(SECTION, slider, undefined)).toBeUndefined();
    expect(createTab).not.toHaveBeenCalled();
  });
});

test('an open list of results follows whether speech is recognised on this device, both ways', () => {
  vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false);
  createRoot((dispose) => {
    const found = createMemo(() => hasSection(searchSettings('Transcription')));
    expect(found()).toBe(false);
    vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(true);
    availability.listeners.forEach((listener) => listener());
    expect(found()).toBe(true);
    vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false);
    availability.listeners.forEach((listener) => listener());
    expect(found()).toBe(false);
    dispose();
  });
});

function hasSection(items: ReturnType<typeof searchSettings>) {
  return items.some((item) => item.sectionId === SECTION);
}
