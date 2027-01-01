// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import {ChatType} from '@components/chat/chatType';

const mocks = vi.hoisted(() => ({joinGroupCall: vi.fn(), joinLiveStream: vi.fn(), stream: false}));
vi.mock('@lib/rootScope', async() => {
  const {default: EventListenerBase} = await import('@helpers/eventListenerBase');
  const getCall = () => ({_: 'groupCall', id: '77', title: 'Evening talk', participants_count: 3, pFlags: mocks.stream ? {rtmp_stream: true} : {}});
  return {
    default: Object.assign(new EventListenerBase(), {
      managers: {appGroupCallsManager: {
        getGroupCallFull: async() => getCall(),
        getGroupCallPreview: async() => ({call: getCall(), peerIds: []})
      }}
    })
  };
});
vi.mock('@stores/peers', () => ({useChat: () => () => ({_: 'channel', pFlags: {broadcast: true, call_active: true, call_not_empty: true}})}));
vi.mock('@stores/fullPeers', () => ({useFullPeer: () => () => ({_: 'channelFull', call: {_: 'inputGroupCall', id: '77', access_hash: '1'}})}));
vi.mock('@components/groupCall/hooks', () => ({useCurrentGroupCall: () => (): undefined => undefined}));
vi.mock('@components/rtmp/hooks', () => ({useCurrentRtmpCall: () => ({peerId: (): undefined => undefined})}));
vi.mock('@components/stackedAvatars', () => ({StackedAvatarsTsx: (): null => null}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {appImManager: mocks}}));

const PEER_ID = -5 as PeerId;

test.each([
  ['a video chat', () => import('@components/chat/topbarGroupCall/container'), mocks.joinGroupCall, false],
  ['a stream', () => import('@components/chat/topbarLive/container'), mocks.joinLiveStream, true]
])('a press anywhere on the plate of %s joins it once', async(_name, load, join, stream) => {
  stubComponentGlobals();
  mocks.stream = stream;
  const {default: createPlate} = await load();
  const plate = createPlate({setFloating: () => {}} as any, {type: ChatType.Chat} as any, {} as any);
  onTestFinished(() => plate.destroy());
  document.body.append(plate.container);
  plate.setPeerId(PEER_ID);
  await vi.waitFor(() => expect(plate.container.querySelector('.text-bold')).not.toBeNull());
  for(const selector of ['.text-bold', 'button[class*="action-button"]']) {
    join.mockClear();
    plate.container.querySelector<HTMLElement>(selector)!.click();
    expect(join.mock.calls, selector).toEqual([[PEER_ID]]);
  }
});
