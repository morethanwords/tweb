import {flush, onDisk, startSettingsThread as startThread, useSettingsDisk} from '@/tests/helpers/settingsThreads';

useSettingsDisk();

describe.each([
  ['on', false],
  ['off', true]
])('turned %s', (_, wasOn) => {
  const before = {theme: 'day', passcode: {enabled: wasOn, autoLockTimeoutMins: 5}};
  const turned = {...before, passcode: {...before.passcode, enabled: !wasOn}};
  const changedBefore = {...before, theme: 'night'};

  beforeEach(() => onDisk().save('settings', before));

  test('it stays so whatever a thread with the settings of before writes', async() => {
    const other = await startThread();
    expect(await other.commonStateStorage.get('settings'), 'its copy').toEqual(before);

    const changing = await startThread();
    await changing.turnPasscode(turned, !wasOn);
    expect((await onDisk().get<typeof before>('settings')).passcode.enabled).toBe(!wasOn);

    await other.commonStateStorage.set({settings: changedBefore} as any);
    await flush();

    expect(await onDisk().get('settings')).toEqual({...changedBefore, passcode: turned.passcode});
  });

  test('it stays so when a tab hands the thread that turns it the settings of before, while it does', async() => {
    const {commonStateStorage, turnPasscode} = await startThread();
    await turnPasscode(turned, !wasOn, async() => {
      await commonStateStorage.set({settings: changedBefore} as any);
      await flush();
    });

    expect(await onDisk().get('settings')).toEqual({...changedBefore, passcode: turned.passcode});
  });
});

test('the other settings of the passcode are written as the thread has them', async() => {
  const before = {theme: 'day', passcode: {enabled: true, autoLockTimeoutMins: 5}};
  await onDisk().save('settings', before);

  const {commonStateStorage} = await startThread();
  await commonStateStorage.set({settings: {...before, passcode: {enabled: true, autoLockTimeoutMins: 60}}} as any);
  await flush();

  expect(await onDisk().get('settings')).toEqual({theme: 'day', passcode: {enabled: true, autoLockTimeoutMins: 60}});
});
