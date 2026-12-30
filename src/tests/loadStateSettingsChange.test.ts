// @vitest-environment ./src/tests/domEnv.ts
import {AUTH_KEY, SIGNED_IN, storage, states, common, harness, load, resetLoadState, signInTwoAccounts} from '@/tests/helpers/loadStateHarness';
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
  delete (read.stickers as Partial<typeof read.stickers>).loop;
  common.settings = structuredClone(read);

  const loaded = await load();

  expect(loaded[1].common.settings.stickers.loop).toBe(SETTINGS_INIT.stickers.loop);
  expect(loaded[1].settingsChange).toEqual({keys: [joinDeepPath('stickers', 'loop')], from: {settings: read}});
});

test('what is moved out of the settings is written', async() => {
  const key = '1:42';
  const read = {...structuredClone(SETTINGS_INIT), aiSendStyles: {[key]: JSON.stringify({toneNameOrId: 'formal'})}};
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

test('a stored value whose default is unset is kept: the birthdays hidden for the day', async() => {
  states[1].birthdayContactsDismissedDayKey = '2026-11-24';

  const loaded = await load();

  expect(loaded[1].state.birthdayContactsDismissedDayKey).toBe('2026-11-24');
});

test.each([true, false])('loading account state restores the saved folder tag setting (%s)', async(enabled) => {
  signInTwoAccounts();
  states[1].filtersTagsEnabled = enabled;

  const loaded = await load();

  expect(loaded[1].state.filtersTagsEnabled).toBe(enabled);
  expect(loaded[2].state.filtersTagsEnabled).toBeUndefined();
});

test('a stored setting whose default is null is kept', async() => {
  const until = Date.now() + 60000;
  common.settings = structuredClone(SETTINGS_INIT);
  common.settings.passcode.canAttemptAgainOn = until;

  const loaded = await load();

  expect(loaded[1].common.settings.passcode.canAttemptAgainOn).toBe(until);
  expect(loaded[1].settingsChange!.keys).toEqual([]);
});
