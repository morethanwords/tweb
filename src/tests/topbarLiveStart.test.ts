// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {createSignal} from 'solid-js';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  ended: undefined as undefined | (() => Promise<any>),
  full: undefined as any,
  chat: undefined as any,
  setHidden: vi.fn()
}));
vi.mock('@lib/rootScope', async() => {
  const {default: EventListenerBase} = await import('@helpers/eventListenerBase');
  return {
    default: Object.assign(new EventListenerBase(), {
      managers: {
        appProfileManager: {getProfileByPeerId: async() => structuredClone(mocks.full)},
        appGroupCallsManager: {
          getGroupCallFull: async(id: string) => id === '76' ? mocks.ended!() : {_: 'groupCall', id, participants_count: 3, pFlags: {rtmp_stream: true}}
        }
      }
    })
  };
});
vi.mock('@stores/peers', () => ({useChat: () => mocks.chat}));
vi.mock('@components/rtmp/hooks', () => ({useCurrentRtmpCall: () => ({peerId: (): undefined => undefined})}));
vi.mock('@components/chat/topbarLive/topbarLive', () => ({TopbarLive: (): null => null}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));
vi.mock('@components/chat/topbarPlate', async() => {
  const {createRoot} = await import('solid-js');
  return {
    default: {ActionButton: (): null => null},
    createTopbarPlate: ({render}: any) => {
      createRoot(() => render({setHidden: mocks.setHidden}));
      return {};
    }
  };
});

import rootScope from '@lib/rootScope';
import createChatLivePlate from '@components/chat/topbarLive/container';

const PEER_ID = -5 as PeerId;

const channel = (live: boolean) => ({
  _: 'channel',
  pFlags: {broadcast: true, ...(live && {call_active: true, call_not_empty: true})}
});
const update = async() => {
  rootScope.dispatchEvent('peer_full_update', PEER_ID);
  await pause(0);
};

test('the bar appears when a stream starts in the channel that is open, and goes with it', async() => {
  const [chat, setChat] = createSignal(channel(false));
  mocks.chat = chat;
  mocks.full = {_: 'channelFull', id: 5, pFlags: {}};

  createChatLivePlate({setFloating: () => {}} as any, {} as any, {} as any).setPeerId(PEER_ID);
  await pause(0);
  expect(mocks.setHidden).toHaveBeenLastCalledWith(true);

  setChat(channel(true));
  mocks.full = {...mocks.full, call: {_: 'inputGroupCall', id: '77', access_hash: '1'}};
  await update();
  expect(mocks.setHidden).toHaveBeenLastCalledWith(false);

  setChat(channel(false));
  delete mocks.full.call;
  await update();
  expect(mocks.setHidden).toHaveBeenLastCalledWith(true);
});

test.each([
  ['the call cannot be asked for', () => Promise.reject({type: 'NETWORK'})],
  ['the stream ended meanwhile', async() => ({_: 'groupCallDiscarded', id: '76'})]
])('the bar comes with the next stream though %s', async(_name, ended) => {
  const [chat] = createSignal(channel(true));
  mocks.chat = chat;
  mocks.full = {_: 'channelFull', id: 5, pFlags: {}, call: {_: 'inputGroupCall', id: '76', access_hash: '1'}};
  mocks.ended = ended;
  createChatLivePlate({setFloating: () => {}} as any, {} as any, {} as any).setPeerId(PEER_ID);
  await update();
  expect(mocks.setHidden).toHaveBeenLastCalledWith(true);

  mocks.full = {...mocks.full, call: {_: 'inputGroupCall', id: '77', access_hash: '1'}};
  await update();
  expect(mocks.setHidden).toHaveBeenLastCalledWith(false);
});
