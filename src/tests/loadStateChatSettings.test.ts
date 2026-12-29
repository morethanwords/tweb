// @vitest-environment ./src/tests/domEnv.ts
import {states, common, harness, load, resetLoadState, signInTwoAccounts} from '@/tests/helpers/loadStateHarness';

const CHAT = -100;

beforeEach(() => {
  resetLoadState();
  signInTwoAccounts();
  common.settings = {
    savedAsForum: true,
    translations: {peers: {[CHAT]: 'de'}, enabledPeers: {[CHAT]: true}, enabled: true, showInMenu: true, doNotTranslate: ['fr']},
    stickers: {suggest: 'all', dynamicPackOrder: true, loop: true, hiddenGroupSets: {100: '7'}, hiddenGroupEmojiSets: {}}
  };
});

describe('what the settings kept of chats', () => {
  test('goes to every account signed in, and none stays there', async() => {
    const loaded = await load();

    for(const accountNumber of [1, 2] as const) {
      const {state, pushedKeys} = loaded[accountNumber];
      expect(state.savedAsForum).toBe(true);
      expect(state.translationLanguages).toEqual({[CHAT]: 'de'});
      expect(state.translatedPeers).toEqual({[CHAT]: true});
      expect(state.hiddenGroupSets).toEqual({100: '7'});
      expect([...pushedKeys]).toEqual(expect.arrayContaining(['savedAsForum', 'translationLanguages', 'translatedPeers', 'hiddenGroupSets']));
    }

    expect(loaded[1].state.translatedPeers).not.toBe(loaded[2].state.translatedPeers);
    expect(loaded[3].state.savedAsForum).toBe(false);
    expect(loaded[3].state.translatedPeers).toEqual({});

    const {settings} = loaded[1].common;
    expect(settings.savedAsForum).toBe(false);
    expect(settings.translations).toEqual({peers: {}, enabledPeers: {}, enabled: true, showInMenu: true, doNotTranslate: ['fr']});
    expect(settings.stickers.hiddenGroupSets).toEqual({});
  });

  test('is not written over what an account has chosen since', async() => {
    states[1].translationLanguages = {[CHAT]: 'it'};

    const loaded = await load();

    expect(loaded[1].state.translationLanguages).toEqual({[CHAT]: 'it'});
    expect(loaded[2].state.translationLanguages).toEqual({[CHAT]: 'de'});
  });

  test('waits in the settings while an account cannot be read', async() => {
    harness.unreadable = [2];

    const loaded = await load();

    expect(loaded[1].state.savedAsForum).toBe(false);
    expect(loaded[1].common.settings.savedAsForum).toBe(true);
    expect(loaded[1].common.settings.translations.enabledPeers).toEqual({[CHAT]: true});
  });
});
