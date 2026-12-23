import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {User} from '@layer';
import noop from '@helpers/noop';
import {makeUserSavingManager} from '@/tests/helpers/contactsManager';
import {AppProfileManager} from '@appManagers/appProfileManager';

const USER_ID = 10 as UserId;

function setup(hasFull: boolean) {
  const getProfile = vi.fn().mockResolvedValue({});
  const {manager} = makeUserSavingManager();
  Object.assign(manager as any, {
    appStoriesManager: {saveApiPeerStories: noop},
    appProfileManager: Object.assign(Object.create(AppProfileManager.prototype), {
      usersFull: hasFull ? {[USER_ID]: {_: 'userFull', id: USER_ID, pFlags: {}}} : {},
      getProfile
    })
  });

  const user = (stars?: number): User.user => ({_: 'user', id: USER_ID, access_hash: '1', first_name: 'Anna', send_paid_messages_stars: stars, pFlags: {}});
  manager.saveApiUser(user());
  return {manager, user, getProfile};
}

describe('a user whose messages start to cost', () => {
  it('has their full profile asked for again', () => {
    const {manager, user, getProfile} = setup(true);
    manager.saveApiUser(user(10));
    expect(getProfile).toHaveBeenCalledWith(USER_ID, true);
  });

  it('is not asked about again while the price stays', () => {
    const {manager, user, getProfile} = setup(true);
    manager.saveApiUser(user());
    expect(getProfile).not.toHaveBeenCalled();
  });

  it('is not asked about when no full profile of them is here', () => {
    const {manager, user, getProfile} = setup(false);
    manager.saveApiUser(user(10));
    expect(getProfile).not.toHaveBeenCalled();
  });
});
