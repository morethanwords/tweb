import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {RequirementToContact} from '@layer';
import {AppUsersManager} from '@appManagers/appUsersManager';
import pause from '@helpers/schedulers/pause';

const PAID: RequirementToContact = {_: 'requirementToContactPaidMessages', stars_amount: 10};

function setup(invokeApi: ReturnType<typeof vi.fn>, knownUserIds: UserId[] = [7, 8]) {
  const manager = Object.assign(Object.create(AppUsersManager.prototype), {
    requirementsToContactPromises: new Map(),
    requirementsToContactProcessing: false,
    apiManager: {invokeApi},
    rootScope: {premium: false},
    users: Object.fromEntries(knownUserIds.map((userId) => [userId, {_: 'user', id: userId, access_hash: '1', pFlags: {}}])),
    appPeersManager: {getMessageWithPeer: (): undefined => undefined}
  }) as AppUsersManager;

  return {manager, invokeApi};
}

describe('what writing to a user requires', () => {
  it('is the server\'s answer, for each user of the batch', async() => {
    const {manager, invokeApi} = setup(vi.fn().mockResolvedValue([PAID, {_: 'requirementToContactEmpty'}]));
    await expect(Promise.all([manager.getStarsAmount(7, true), manager.getStarsAmount(8, true)])).resolves.toEqual([10, undefined]);
    await pause(50);
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  it('is none when the server refuses, and the batch is not sent again', async() => {
    const {manager, invokeApi} = setup(vi.fn().mockRejectedValue({type: 'FLOOD_WAIT_120'}));
    await expect(manager.getStarsAmount(7, true)).resolves.toBeUndefined();
    await pause(50);
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  it('is none for a user the answer leaves out', async() => {
    const {manager} = setup(vi.fn().mockResolvedValue([PAID]));
    await expect(Promise.all([manager.getStarsAmount(7, true), manager.getStarsAmount(8, true)])).resolves.toEqual([10, undefined]);
  });

  it('is still asked after a batch that could not be sent', async() => {
    const invokeApi = vi.fn().mockResolvedValue([PAID]);
    const {manager} = setup(invokeApi, [7]);
    await expect(manager.getStarsAmount(9, true)).resolves.toBeUndefined();
    expect(invokeApi).not.toHaveBeenCalled();

    await expect(manager.getStarsAmount(7, true)).resolves.toBe(10);
  });
});
