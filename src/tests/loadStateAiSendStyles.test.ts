// * the AI editor's requests kept for chats were among the settings, which a passcode does not encrypt (they are read
// * before it is entered): loading moves each to the state of the account that kept it, which a passcode does encrypt
import {AUTH_KEY, SIGNED_IN, storage, states, common, harness, load, resetLoadState} from '@/tests/helpers/loadStateHarness';
import {getAiSendStyleKey, keepAiSendStyle} from '@components/chat/aiSendStyles';

const formal = keepAiSendStyle({customPrompt: 'Be formal'});
const brief = keepAiSendStyle({customPrompt: 'Be brief'});

beforeEach(() => {
  resetLoadState();
  storage.values.account1 = {dcId: 2, dc2_auth_key: AUTH_KEY, userId: '1'};
  storage.values.account2 = {dcId: 2, dc2_auth_key: AUTH_KEY, userId: '20'};
  states[1] = {userId: 1, authState: SIGNED_IN};
  states[2] = {userId: 20, authState: SIGNED_IN};
});

describe('the AI editor\'s requests kept for chats', () => {
  test('go from the settings to the account that kept each, and none stays there', async() => {
    const ofFirst = getAiSendStyleKey(1 as PeerId, 42 as PeerId);
    const ofSecond = getAiSendStyleKey(20 as PeerId, -1001 as PeerId, 7);
    const ofNobody = getAiSendStyleKey(2 as PeerId, 42 as PeerId);
    common.settings = {aiSendStyles: {[ofFirst]: formal, [ofSecond]: brief, [ofNobody]: brief}};

    const loaded = await load();

    // * what is moved is written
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
    const key = getAiSendStyleKey(1 as PeerId, 42 as PeerId);
    states[1].aiSendStyles = {[key]: formal};
    common.settings = {aiSendStyles: {[key]: brief}};

    const loaded = await load();

    expect(loaded[1].state.aiSendStyles).toEqual({[key]: formal});
    expect(loaded[1].pushedKeys.has('aiSendStyles')).toBe(false);
    expect(loaded[1].common.settings.aiSendStyles).toEqual({});
  });

  test('stay as they are once the settings have none', async() => {
    const key = getAiSendStyleKey(1 as PeerId, 42 as PeerId);
    states[1].aiSendStyles = {[key]: formal};
    common.settings = {aiSendStyles: {}};

    const loaded = await load();

    expect(loaded[1].state.aiSendStyles).toEqual({[key]: formal});
    expect(loaded[1].pushedKeys.has('aiSendStyles')).toBe(false);
  });

  test('of an account whose state could not be read wait in the settings for the next start', async() => {
    const ofFirst = getAiSendStyleKey(1 as PeerId, 42 as PeerId);
    const ofSecond = getAiSendStyleKey(20 as PeerId, 42 as PeerId);
    common.settings = {aiSendStyles: {[ofFirst]: formal, [ofSecond]: brief}};
    harness.unreadable = [2];

    const loaded = await load();

    expect(loaded[1].state.aiSendStyles).toEqual({[ofFirst]: formal});
    expect(loaded[2].pushedKeys.has('aiSendStyles')).toBe(false);
    expect(loaded[1].common.settings.aiSendStyles).toEqual({[ofSecond]: brief});
  });
});
