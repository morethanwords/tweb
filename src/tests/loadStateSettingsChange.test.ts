// * the settings are kept for the whole site, and a tab of another MTProto worker may change them while this start
// * reads them and its worker takes them: what the start writes of them is only what it fills in or moves, each where
// * it is still as it was read (the first account's `settingsChange`)
import {AUTH_KEY, SIGNED_IN, storage, states, common, harness, load, resetLoadState} from '@/tests/helpers/loadStateHarness';
import {getAiSendStyleKey, keepAiSendStyle} from '@components/chat/aiSendStyles';
import {SETTINGS_INIT} from '@config/state';
import {joinDeepPath} from '@helpers/object/setDeepProperty';

beforeEach(() => {
  resetLoadState();
  storage.values.account1 = {dcId: 2, dc2_auth_key: AUTH_KEY, userId: '1'};
  states[1] = {userId: 1, authState: SIGNED_IN};
});

test('settings with nothing to fill in or move are not written', async() => {
  common.settings = structuredClone(SETTINGS_INIT);

  const loaded = await load();

  expect(loaded[1].settingsChange).toEqual({keys: [], from: {settings: SETTINGS_INIT}});
});

test('a setting the settings read lack is the one written, where it is still missing', async() => {
  const read = structuredClone(SETTINGS_INIT);
  delete read.stickers.loop;
  common.settings = structuredClone(read);

  const loaded = await load();

  expect(loaded[1].common.settings.stickers.loop).toBe(SETTINGS_INIT.stickers.loop);
  expect(loaded[1].settingsChange).toEqual({keys: [joinDeepPath('stickers', 'loop')], from: {settings: read}});
});

test('what is moved out of the settings is written', async() => {
  const key = getAiSendStyleKey(1 as PeerId, 42 as PeerId);
  const read = {...structuredClone(SETTINGS_INIT), aiSendStyles: {[key]: keepAiSendStyle({customPrompt: 'Be formal'})}};
  common.settings = structuredClone(read);

  const loaded = await load();

  expect(loaded[1].settingsChange).toEqual({keys: [joinDeepPath('aiSendStyles', key)], from: {settings: read}});
});

test('with no settings kept, all of them are written, while there are still none', async() => {
  const loaded = await load();

  expect(loaded[1].settingsChange).toEqual({keys: [''], from: {settings: undefined}});
});

test('settings that could not be read are not written', async() => {
  harness.commonReadable = false;

  const loaded = await load();

  expect(loaded[1].settingsChange).toEqual({keys: []});
});
