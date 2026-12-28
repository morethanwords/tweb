// @vitest-environment ./src/tests/domEnv.ts
import {readFileSync} from 'fs';
import {resolve} from 'path';
import {createRequire} from 'module';
import {describe, expect, it} from 'vitest';
import generated from '@lib/settingsSearch/generated';
import {getEntries, getSections} from '@lib/settingsSearch/registry';
import lang from '../lang';
import langSign from '../langSign';

const require = createRequire(import.meta.url);

describe('settings search index', () => {
  const sectionIds = new Set(generated.sections.map((section) => section.id));

  it('is up to date with the settings tabs', () => {
    const {build, emit, OUT_FILE} = require('../scripts/generate_settings_search.js');

    expect(readFileSync(OUT_FILE, 'utf8')).toBe(emit(build()));
  });

  it('holds identifiers only, never user-visible text', () => {
    const strings: Record<string, unknown> = {...lang, ...langSign};

    for(const entry of generated.entries) {
      expect(strings, `entry ${entry.id}`).toHaveProperty(entry.titleLangKey);
    }

    for(const section of generated.sections) {
      for(const key of [section.titleLangKey, ...(section.aliasLangKeys || [])]) {
        if(key) expect(strings, `section ${section.id}`).toHaveProperty(key);
      }
    }
  });

  it('gives every entry a unique id inside an existing section', () => {
    const ids = new Set<string>();
    for(const entry of generated.entries) {
      expect(ids.has(entry.id), `duplicate ${entry.id}`).toBe(false);
      ids.add(entry.id);
      expect(sectionIds.has(entry.sectionId), `unknown section ${entry.sectionId}`).toBe(true);
    }
  });

  it('forms one tree rooted at the Settings tab', () => {
    const roots = generated.sections.filter((section) => !section.parentId);
    expect(roots.map((section) => section.id)).toEqual(['AppSettingsTab']);

    for(const section of generated.sections) {
      if(section.parentId) expect(sectionIds.has(section.parentId)).toBe(true);

      const seen = new Set<string>();
      let current: typeof section | undefined = section;
      while(current) {
        const parentId: string | undefined = current.parentId;
        if(!parentId) break;
        expect(seen.has(current.id), `cycle at ${current.id}`).toBe(false);
        seen.add(current.id);
        current = generated.sections.find((other) => other.id === parentId);
      }
    }
  });

  it('addresses every settings link the clients share', () => {
    const {PROCESSOR_PATHS: handledByTheProcessor} = require('../scripts/generate_settings_search.js');

    const csv = readFileSync(resolve(__dirname, '../scripts/in/settings-links.csv'), 'utf8');
    const paths = csv.split('\n').slice(1).filter(Boolean)
    .map((line) => line.split(',')[0].replace(/^tg:\/\/settings\/?/, '').replace(/\/$/, ''));

    const addressed = new Set(generated.links.map((link) => link.path));
    for(const path of paths) {
      expect(addressed.has(path) || handledByTheProcessor.has(path), `unaddressed ${path}`).toBe(true);
    }
  });

  it.each([
    ['privacy/auto-delete', 'AppMessagesAutoDeleteTab', undefined],
    ['privacy/auto-delete/set-custom', 'AppMessagesAutoDeleteTab', 'AutoDeleteMessages.SetOtherTime'],
    ['privacy/passkey', 'AppPrivacyAndSecurityTab', 'Privacy.Passkeys'],
    ['privacy/passkey/create', 'AppPrivacyAndSecurityTab', 'Privacy.Passkeys'],
    ['privacy/gifts', 'AppPrivacyGiftsTab', undefined],
    ['privacy/gifts/show-icon', 'AppPrivacyGiftsTab', 'Privacy.GiftsShowIcon'],
    ['privacy/gifts/accepted-types', 'AppPrivacyGiftsTab', 'Privacy.GiftsAcceptedTypes'],
    ['privacy/gifts/never', 'AppPrivacyGiftsTab', 'PrivacySettingsController.NeverAllow'],
    ['privacy/gifts/always', 'AppPrivacyGiftsTab', 'PrivacySettingsController.AlwaysAllow'],
    ['privacy/saved-music', 'AppPrivacySavedMusicTab', undefined],
    ['privacy/saved-music/never', 'AppPrivacySavedMusicTab', 'PrivacySettingsController.NeverAllow'],
    ['privacy/saved-music/always', 'AppPrivacySavedMusicTab', 'PrivacySettingsController.AlwaysAllow']
  ])('opens tg://settings/%s where it is', (path, sectionId, highlight) => {
    const link = generated.links.find((link) => link.path === path);
    expect(link?.sectionId).toBe(sectionId);
    expect(link?.highlight).toBe(highlight);
  });

  it('points every link at a section that can open it', () => {
    const seen = new Set<string>();
    for(const link of generated.links) {
      expect(seen.has(link.path), `duplicate ${link.path}`).toBe(false);
      seen.add(link.path);
      expect(sectionIds.has(link.sectionId), `unknown section in ${link.path}`).toBe(true);
      expect(getSections().has(link.sectionId), `${link.path} lands in a step the search cannot open`).toBe(true);

      if(link.highlight) {
        expect({...lang, ...langSign}, `unknown string in ${link.path}`).toHaveProperty(link.highlight);
      }
    }
  });

  it('covers the settings a user would look for', () => {
    const byKey = new Set(generated.entries.map((entry) => entry.titleLangKey));
    for(const key of ['ChatBackground', 'BlockedUsers', 'TwoStepVerification', 'AutoDeleteMessages', 'TextSize', 'GeneralSettings.IncreaseContrast']) {
      expect(byKey.has(key as any), `missing ${key}`).toBe(true);
    }
  });

  it('finds the keyboard and screen-reader switch in General: the Experimental tab, which has it too, is not searched', () => {
    const entries = getEntries().filter((entry) => entry.titleLangKey === 'Experimental.A11y');
    expect(entries.map((entry) => entry.sectionId)).toEqual(['AppGeneralSettingsTab']);
    expect(lang['Experimental.A11y.SearchKeywords'].split(', ')).toEqual(expect.arrayContaining(['accessibility', 'screen reader']));
  });

  it('leaves out what a tab only shows in a toast it builds, with no control on the screen to point at', () => {
    const ids = new Set(generated.entries.map((entry) => entry.id));
    expect(ids.has('AppSpeechToTextTab:SpeechToText.View')).toBe(false);
    expect(ids.has('AppSpeechToTextTab:SpeechToText.TranscriptionCloud')).toBe(true);
  });
});
