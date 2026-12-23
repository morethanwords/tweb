import {AppUsersManager} from '@appManagers/appUsersManager';
import '@helpers/peerIdPolyfill';

describe('importContact of a number not on Telegram', () => {
  test('fails with NO_USER that survives the trip from the worker', async() => {
    const manager = new AppUsersManager();
    Object.assign(manager, {
      importContacts: vi.fn().mockResolvedValue([])
    });

    const error = await manager.importContact('Name', '', '+99900000000').then(
      (): unknown => undefined,
      (err: unknown) => err
    );

    // The worker's structured clone drops custom properties on Error objects, including the type the popup reads.
    expect((structuredClone(error) as ApiError)?.type).toBe('NO_USER');
  });
});
