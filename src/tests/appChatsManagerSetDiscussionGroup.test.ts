import '@helpers/peerIdPolyfill';
import {AppChatsManager} from '@appManagers/appChatsManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import type {ChatFull, InputChannel} from '@layer';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';

const CHANNEL_ID = 100 as ChatId;
const GROUP_ID = 200 as ChatId;

function setup({linked, cached = [CHANNEL_ID, GROUP_ID]}: {linked: boolean, cached?: ChatId[]}) {
  const fulls = new Map(cached.map((id) => [id, {
    _: 'channelFull',
    pFlags: {},
    linked_chat_id: linked ? (id === GROUP_ID ? CHANNEL_ID : GROUP_ID) : undefined
  } as ChatFull.channelFull]));
  const invokeApi = vi.fn((_method: string, _params: any): Promise<any> => Promise.resolve(true));
  const profileManager = Object.assign(new AppProfileManager() as any, {
    rootScope: {dispatchEvent: vi.fn()},
    getChannelFull: async(id: ChatId) => fulls.get(id),
    chatsFull: Object.fromEntries(fulls)
  });
  const manager = Object.assign(Object.create(AppChatsManager.prototype), {
    apiManager: {invokeApi},
    appProfileManager: profileManager,
    rootScope: profileManager.rootScope,
    getChat: () => undefined,
    getChannelInput: (id: ChatId): InputChannel => id ? {_: 'inputChannel', channel_id: id, access_hash: '0'} : {_: 'inputChannelEmpty'}
  }) as AppChatsManager;
  return {
    manager,
    invokeApi,
    linkedTo: (id: ChatId) => fulls.get(id)!.linked_chat_id,
    sent: () => {
      const {broadcast, group} = invokeApi.mock.calls[0][1];
      return [broadcast.channel_id, group.channel_id];
    },
    updated: () => dispatchedEvents(profileManager.rootScope.dispatchEvent, 'chat_full_update').sort()
  };
}

test('a channel unlinked from its group and the group no longer point at each other', async() => {
  const {manager, linkedTo, sent, updated} = setup({linked: true});
  await manager.setDiscussionGroup(CHANNEL_ID, 0);
  expect(sent()).toEqual([CHANNEL_ID, undefined]);
  expect(linkedTo(CHANNEL_ID)).toBeUndefined();
  expect(linkedTo(GROUP_ID)).toBeUndefined();
  expect(updated()).toEqual([CHANNEL_ID, GROUP_ID]);
});

test('a group is unlinked in its own name, with nothing known of the channel', async() => {
  const {manager, linkedTo, sent, updated} = setup({linked: true, cached: [GROUP_ID]});
  await manager.setDiscussionGroup(0, GROUP_ID);
  expect(sent()).toEqual([undefined, GROUP_ID]);
  expect(linkedTo(GROUP_ID)).toBeUndefined();
  expect(updated()).toEqual([GROUP_ID]);
});

test('a group unlinked in its own name takes the link off the channel too, when it is known', async() => {
  const {manager, linkedTo} = setup({linked: true});
  await manager.setDiscussionGroup(0, GROUP_ID);
  expect(linkedTo(CHANNEL_ID)).toBeUndefined();
  expect(linkedTo(GROUP_ID)).toBeUndefined();
});

test('a group already unlinked from another device is unlinked here too', async() => {
  const {manager, invokeApi, linkedTo} = setup({linked: true});
  invokeApi.mockRejectedValueOnce({type: 'LINK_NOT_MODIFIED'});
  await manager.setDiscussionGroup(0, GROUP_ID);
  expect(linkedTo(CHANNEL_ID)).toBeUndefined();
  expect(linkedTo(GROUP_ID)).toBeUndefined();
});

test('a refused unlinking changes nothing', async() => {
  const {manager, invokeApi, linkedTo} = setup({linked: true});
  const refusal = {type: 'CHAT_ADMIN_REQUIRED'};
  invokeApi.mockRejectedValueOnce(refusal);
  await expect(manager.setDiscussionGroup(0, GROUP_ID)).rejects.toBe(refusal);
  expect(linkedTo(GROUP_ID)).toBe(CHANNEL_ID);
});

test('a linked group and channel point at each other', async() => {
  const {manager, linkedTo, updated} = setup({linked: false});
  await manager.setDiscussionGroup(CHANNEL_ID, GROUP_ID);
  expect(linkedTo(CHANNEL_ID)).toBe(GROUP_ID);
  expect(linkedTo(GROUP_ID)).toBe(CHANNEL_ID);
  expect(updated()).toEqual([CHANNEL_ID, GROUP_ID]);
});
