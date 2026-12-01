import {createSignal} from 'solid-js';
import rtmpCallsController, {RtmpCallInstance} from '@lib/calls/rtmpCallsController';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {NULL_PEER_ID} from '@appManagers/constants';

export function useCurrentRtmpCall() {
  const [call, setCall] = createSignal<RtmpCallInstance>(rtmpCallsController.currentCall, {equals: false});
  const [peerId, setPeerId] = createSignal<PeerId>(NULL_PEER_ID);

  subscribeOn(rtmpCallsController)('currentCallChanged', (call) => {
    setCall(call);
    setPeerId(call?.peerId);
  });

  subscribeOn(rtmpCallsController)('startedJoining', (peerId) => {
    setPeerId(peerId);
  });

  // * the stream is not being joined any more: its channel is the current call's no longer
  subscribeOn(rtmpCallsController)('joinFailed', (failedPeerId) => {
    if(peerId() === failedPeerId) setPeerId(call()?.peerId ?? NULL_PEER_ID);
  });

  return {call, peerId};
}
