import {describe, expect, test, vi} from 'vitest';
import {createMemo, createRoot} from 'solid-js';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {searchSettings} from '@lib/settingsSearch';
import {loadSectionConditions} from '@lib/settingsSearch/openers';

vi.mock('@lib/dictation/speechAvailability', () => ({
  isOnDeviceSpeechAvailable: () => true,
  onSpeechToTextAvailabilityChange: () => () => {}
}));

const SECTION = 'AppSpeechToTextTab';

describe('the first settings search after a page load', () => {
  test('an open list of results comes to have Transcription, as every later search does', async() => {
    installLocalStrings();
    await createRoot(async(dispose) => {
      const found = createMemo(() => searchSettings('Transcription').map((item) => item.sectionId));
      await vi.waitFor(() => expect(found()).toContain(SECTION));
      dispose();
    });
  });

  test('a search once the search has opened has it', async() => {
    await loadSectionConditions();
    expect(searchSettings('Auto-Detect').map((item) => item.sectionId)).toContain(SECTION);
  });
});
