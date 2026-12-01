import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

vi.mock('@lib/calls/callTransitionCoordinator', () => ({
  default: {run: <T>(callback: () => Promise<T>) => callback()}
}));
vi.mock('@lib/apiManagerProxy', () => ({
  default: {
    serviceMessagePort: {
      addEventListener: vi.fn(),
      invokeVoid: vi.fn()
    }
  }
}));
vi.mock('@lib/rootScope', () => ({
  default: {addEventListener: vi.fn()}
}));

import {createRoot} from 'solid-js';
import rtmpCallsController, {RtmpCallsController} from '@lib/calls/rtmpCallsController';
import {useCurrentRtmpCall} from '@components/rtmp/hooks';
import {NULL_PEER_ID} from '@appManagers/constants';
import type {DataJSON, Update} from '@layer';
import deferred from './helpers/deferred';


// * the channel whose stream is joined
const CHAT_ID = 7 as ChatId;

const INPUT_CALL = {
  _: 'inputGroupCall',
  id: 'rtmp-call',
  access_hash: 'rtmp-hash'
} as const;

function joinUpdate(data = '{"rtmp":true}'): Update.updateGroupCallConnection & {acceptedCallInput: typeof INPUT_CALL} {
  return {
    _: 'updateGroupCallConnection',
    pFlags: {},
    params: {_: 'dataJSON', data},
    acceptedCallInput: INPUT_CALL
  };
}

function makeController(
  joinGroupCall: (...args: any[]) => Promise<ReturnType<typeof joinUpdate>>,
  canManageCalls = false
) {
  const hangUp = vi.fn(async() => {});
  const leaveGroupCall = vi.fn(async() => {});
  const controller = new RtmpCallsController();
  Object.assign(controller as any, {
    managers: {
      appChatsManager: {
        hasRights: vi.fn(async(_chatId: ChatId, action: string) => action === 'manage_call' && canManageCalls)
      },
      appProfileManager: {
        getChatFull: vi.fn(async() => ({
          _: 'channelFull',
          pFlags: {},
          id: CHAT_ID,
          about: '',
          read_inbox_max_id: 0,
          read_outbox_max_id: 0,
          unread_count: 0,
          chat_photo: {_: 'photoEmpty', id: '0'},
          notify_settings: {_: 'peerNotifySettings', pFlags: {}},
          bot_info: [],
          pinned_msg_id: 0,
          common_chats_count: 0,
          call: INPUT_CALL
        }))
      },
      appGroupCallsManager: {
        getGroupCallFull: vi.fn(async() => ({
          _: 'groupCall',
          pFlags: {rtmp_stream: true},
          id: INPUT_CALL.id,
          access_hash: INPUT_CALL.access_hash,
          participants_count: 0,
          unmuted_video_limit: 0,
          version: 1
        })),
        hangUp,
        joinGroupCall,
        leaveGroupCall
      }
    }
  });
  return {controller, hangUp, leaveGroupCall};
}

describe('RtmpCallsController recovery serialization', () => {
  it('leaves only the viewer-owned call when a close completes after replacement', async() => {
    const joinGroupCall = vi.fn().mockResolvedValue(joinUpdate());
    const {controller, hangUp} = makeController(joinGroupCall);
    await controller.joinCall(CHAT_ID);
    const viewerCall = controller.currentCall;

    const replacement = {...viewerCall, cleanup: vi.fn()} as any;
    Object.assign(controller as any, {_currentCall: replacement});

    await expect(controller.leaveCall(true, viewerCall)).resolves.toBe(false);
    expect(controller.currentCall).toBe(replacement);
    expect(hangUp).not.toHaveBeenCalled();

    await expect(controller.leaveCall(false, replacement)).resolves.toBe(true);
    expect(hangUp).toHaveBeenCalledWith(INPUT_CALL.id, replacement.ssrc);
  });

  it('single-flights rejoin and compensates a response accepted after direct leave', async() => {
    const rejoinRpc = deferred<ReturnType<typeof joinUpdate>>();
    const joinGroupCall = vi.fn()
    .mockResolvedValueOnce(joinUpdate())
    .mockReturnValueOnce(rejoinRpc.promise);
    const {controller, hangUp, leaveGroupCall} = makeController(joinGroupCall);

    await controller.joinCall(CHAT_ID);
    const oldSsrc = controller.currentCall.ssrc;
    const firstRejoin = controller.rejoinCall();
    const secondRejoin = controller.rejoinCall();
    expect(secondRejoin).toBe(firstRejoin);
    await vi.waitFor(() => expect(joinGroupCall).toHaveBeenCalledTimes(2));
    const rejoinData = JSON.parse(joinGroupCall.mock.calls[1][1].data);

    await controller.leaveCall();
    expect(hangUp).toHaveBeenCalledWith(INPUT_CALL.id, oldSsrc);
    expect(controller.currentCall).toBeUndefined();

    rejoinRpc.resolve(joinUpdate());
    await firstRejoin;

    expect(leaveGroupCall).toHaveBeenCalledTimes(1);
    expect(leaveGroupCall).toHaveBeenCalledWith(INPUT_CALL, rejoinData.ssrc);
    expect(controller.currentCall).toBeUndefined();
  });

  it.each([
    ['malformed answer', '{'],
    ['non-RTMP answer', '{"rtmp":false}']
  ])('compensates an accepted initial join with a %s', async(_label, responseData) => {
    const joinGroupCall = vi.fn(async(_callId: unknown, _data: DataJSON) => joinUpdate(responseData));
    const {controller, leaveGroupCall} = makeController(joinGroupCall);

    await expect(controller.joinCall(CHAT_ID)).rejects.toBeInstanceOf(Error);

    const requestData = JSON.parse(joinGroupCall.mock.calls[0][1].data);
    expect(leaveGroupCall).toHaveBeenCalledTimes(1);
    expect(leaveGroupCall).toHaveBeenCalledWith(INPUT_CALL, requestData.ssrc);
    expect(controller.currentCall).toBeUndefined();
  });
});

// * a link's stream, which the user agreed to watch: never another the chat has started since
describe('RtmpCallsController joining the stream asked for', () => {
  it('joins it while it is the chat\'s', async() => {
    const joinGroupCall = vi.fn().mockResolvedValue(joinUpdate());
    const {controller} = makeController(joinGroupCall);

    await controller.joinCall(CHAT_ID, undefined, INPUT_CALL.id);

    expect(joinGroupCall).toHaveBeenCalledTimes(1);
    expect(joinGroupCall.mock.calls[0][0]).toBe(INPUT_CALL.id);
  });

  it('joins nothing once the chat has another', async() => {
    const joinGroupCall = vi.fn().mockResolvedValue(joinUpdate());
    const {controller} = makeController(joinGroupCall);

    await expect(controller.joinCall(CHAT_ID, undefined, 'an-ended-call')).rejects.toBeInstanceOf(Error);

    expect(joinGroupCall).not.toHaveBeenCalled();
    expect(controller.currentCall).toBeUndefined();
  });
});

describe('RtmpCallsController stream management', () => {
  // The channel's owner and any admin allowed to manage its calls run the stream (tdesktop
  // canManageGroupCall); `can_delete_channel` is the owner's alone.
  it.each([
    ['lets an admin with the right to manage calls run the stream', true],
    ['keeps a viewer without that right a viewer', false]
  ])('%s', async(_title, canManageCalls) => {
    const {controller} = makeController(vi.fn().mockResolvedValue(joinUpdate()), canManageCalls);
    await controller.joinCall(CHAT_ID);
    expect(controller.currentCall.admin).toBe(canManageCalls);
  });
});

// * While a channel's stream is being joined, its plate over the chat ("watch") and its profile's action step aside
// * (useCurrentRtmpCall's peerId). A join that does not get in - the stream is over, the network failed - gives them
// * back: before, they stayed hidden for that channel until another stream was joined.
describe('joining a channel\'s stream', () => {
  // * the hook as the plate and the profile use it, and the channel's stream joined with its full chat from `getChatFull`
  function startJoin(getChatFull: () => Promise<any>) {
    const managers: any = {appProfileManager: {getChatFull}};
    Object.assign(rtmpCallsController as any, {managers});
    return createRoot((dispose) => ({
      current: useCurrentRtmpCall(),
      joining: rtmpCallsController.joinCall(CHAT_ID, {accountNumber: 1, managers, myId: 1 as PeerId}),
      dispose
    }));
  }

  it('gives the channel its plate and profile action back when the join does not get in', async() => {
    const chatFull = deferred<any>();
    const {current, joining, dispose} = startJoin(() => chatFull.promise);
    // * while it is joined, the channel's plate steps aside
    expect(current.peerId()).toBe(CHAT_ID.toPeerId(true));

    chatFull.reject(new Error('network'));
    await expect(joining).rejects.toThrow('network');
    expect(current.peerId()).toBe(NULL_PEER_ID);
    dispose();
  });

  it('leaves another channel being joined meanwhile as it is', async() => {
    const {current, joining, dispose} = startJoin(() => Promise.reject(new Error('over')));
    // * the user asked for another channel's stream before the first answered
    const nextPeerId = (8 as ChatId).toPeerId(true);
    (rtmpCallsController as any).dispatchEvent('startedJoining', nextPeerId);
    await expect(joining).rejects.toThrow('over');
    expect(current.peerId()).toBe(nextPeerId);
    dispose();
  });
});
