// @vitest-environment ./src/tests/domEnv.ts
import {states, common, harness, load, resetLoadState, signInTwoAccounts} from '@/tests/helpers/loadStateHarness';

// * as the client kept them before the server did: `<account peer id>:<peer thread key>` → JSON
const formal = JSON.stringify({toneNameOrId: 'formal'});
const brief = JSON.stringify({translateTo: 'en'});
// * a chat of the account first signed in
const FIRST_CHAT_KEY = '1:42';

beforeEach(() => {
  resetLoadState();
  signInTwoAccounts();
});

describe('the AI editor\'s requests kept for chats', () => {
  test('go from the settings to the account that kept each, and none stays there', async() => {
    const ofFirst = FIRST_CHAT_KEY;
    const ofSecond = '20:-1001_7';
    const ofNobody = '2:42';
    common.settings = {aiSendStyles: {[ofFirst]: formal, [ofSecond]: brief, [ofNobody]: brief}};

    const loaded = await load();

    expect(loaded[1].state.aiSendStyles).toEqual({[ofFirst]: formal});
    expect(loaded[1].pushedKeys.has('aiSendStyles')).toBe(true);
    expect(loaded[2].state.aiSendStyles).toEqual({[ofSecond]: brief});
    expect(loaded[2].pushedKeys.has('aiSendStyles')).toBe(true);
    expect(loaded[3].state.aiSendStyles).toEqual({});
    expect(loaded[4].state.aiSendStyles).toEqual({});
    for(const accountNumber of [1, 2, 3, 4] as const) {
      expect(loaded[accountNumber].common.settings.aiSendStyles).toEqual({});
    }
  });

  test('are not written over by what the settings still had', async() => {
    const key = FIRST_CHAT_KEY;
    states[1].aiSendStyles = {[key]: formal};
    common.settings = {aiSendStyles: {[key]: brief}};

    const loaded = await load();

    expect(loaded[1].state.aiSendStyles).toEqual({[key]: formal});
    expect(loaded[1].pushedKeys.has('aiSendStyles')).toBe(false);
    expect(loaded[1].common.settings.aiSendStyles).toEqual({});
  });

  test('stay as they are once the settings have none', async() => {
    const key = FIRST_CHAT_KEY;
    states[1].aiSendStyles = {[key]: formal};
    common.settings = {aiSendStyles: {}};

    const loaded = await load();

    expect(loaded[1].state.aiSendStyles).toEqual({[key]: formal});
    expect(loaded[1].pushedKeys.has('aiSendStyles')).toBe(false);
  });

  test('of an account whose state could not be read wait in the settings for the next start', async() => {
    const ofFirst = FIRST_CHAT_KEY;
    const ofSecond = '20:42';
    common.settings = {aiSendStyles: {[ofFirst]: formal, [ofSecond]: brief}};
    harness.unreadable = [2];

    const loaded = await load();

    expect(loaded[1].state.aiSendStyles).toEqual({[ofFirst]: formal});
    expect(loaded[2].pushedKeys.has('aiSendStyles')).toBe(false);
    expect(loaded[1].common.settings.aiSendStyles).toEqual({[ofSecond]: brief});
  });
});
