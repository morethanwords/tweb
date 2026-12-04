import pause from '@helpers/schedulers/pause';
import AppBotsManager from '@appManagers/appBotsManager';
import {SETTLED_BOT_STORES} from '@/tests/helpers/settledBotStores';

const BOT_ID = 7 as BotId;

// * the account's storage: each read and write takes a while, as IndexedDB does
function makeManager() {
  const stored = new Map<string, string>();
  const manager = new AppBotsManager() as any;
  // * the store is the account's user's
  manager.appStoragesManager = SETTLED_BOT_STORES;
  manager.webAppStorage = {
    get: async(key: string): Promise<string> => (await pause(1), stored.get(key)),
    set: async(values: Record<string, string>) => {
      await pause(1);
      for(const key in values) stored.set(key, values[key]);
    },
    delete: async(key: string): Promise<void> => (await pause(1), void stored.delete(key)),
    getAllKeys: async(): Promise<string[]> => [...stored.keys()]
  };

  const deviceKeys = () => [...stored.keys()].filter((key) => key.startsWith(`${BOT_ID}:device:`));
  const used = () => +stored.get(`${BOT_ID}:internal:deviceStorageUsed`);
  return {manager: manager as AppBotsManager, deviceKeys, used};
}

describe('AppBotsManager: a Mini App\'s device storage', () => {
  // * 5 MB in any number of keys, as tdesktop and Android keep it: 10 keys are SecureStorage's limit, not this one's
  it('takes as many keys as the app stores', async() => {
    const {manager, deviceKeys, used} = makeManager();

    const errors = await Promise.all(Array.from({length: 30}, (_, i) => {
      return manager.writeBotDeviceStorage(BOT_ID, 'key' + i, 'value');
    }));

    expect(errors.filter(Boolean)).toEqual([]);
    expect(deviceKeys()).toHaveLength(30);
    expect(used()).toBe(deviceKeys().reduce((sum, key) => sum + key.split(':').pop().length + 'value'.length, 0));
  });

  it('keeps to its 5 MB when the app stores much at once, and counts what it holds', async() => {
    const {manager, deviceKeys, used} = makeManager();
    const twoMegabytes = 'x'.repeat(2 * 1024 * 1024);

    const errors = await Promise.all(['a', 'b', 'c'].map((key) => manager.writeBotDeviceStorage(BOT_ID, key, twoMegabytes)));

    expect(errors).toEqual([null, null, 'QUOTA_EXCEEDED']);
    expect(deviceKeys()).toHaveLength(2);
    expect(used()).toBe(2 * (1 + twoMegabytes.length));
  });

  it('counts nothing once it is cleared, though a write was on its way', async() => {
    const {manager, deviceKeys, used} = makeManager();
    await manager.writeBotDeviceStorage(BOT_ID, 'a', '1');

    await Promise.all([
      manager.writeBotDeviceStorage(BOT_ID, 'b', '2'),
      manager.clearBotDeviceStorage(BOT_ID)
    ]);

    expect(deviceKeys()).toHaveLength(0);
    expect(used()).toBe(0);
  });
});
