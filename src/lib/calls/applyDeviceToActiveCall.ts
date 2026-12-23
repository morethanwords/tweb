import callsController from '@lib/calls/callsController';
import groupCallsController from '@lib/calls/groupCallsController';
import type CallInstanceBase from '@lib/calls/callInstanceBase';
import {CALL_DEVICE_SETTING_KEYS, CallDeviceKind} from '@lib/calls/callDeviceKind';
import {appSettings, setAppSettings} from '@stores/appSettings';

function getActiveCallInstance(): CallInstanceBase<any> | undefined {
  return callsController.currentCall || groupCallsController.groupCall;
}

const deviceChanges: Record<CallDeviceKind, {
  generation: number,
  pending: number,
  confirmedId: string
}> = {
  speaker: {generation: 0, pending: 0, confirmedId: appSettings.callDevices?.speakerId || ''},
  microphone: {generation: 0, pending: 0, confirmedId: appSettings.callDevices?.microphoneId || ''},
  camera: {generation: 0, pending: 0, confirmedId: appSettings.callDevices?.cameraId || ''}
};

export default function applyDeviceToActiveCall(kind: CallDeviceKind, deviceId: string): Promise<boolean> {
  const instance = getActiveCallInstance();
  if(!instance) return Promise.resolve(true);

  switch(kind) {
    case 'speaker':
      return instance.setOutputDeviceId(deviceId);
    case 'microphone':
      return instance.setInputAudioDeviceId(deviceId);
    case 'camera':
      return instance.setInputVideoDeviceId(deviceId);
  }
}

/** False when no call sends `track` (yet), a microphone change is under way (the user's pick is never overtaken) or a newer change superseded this */
export async function recaptureCallMicrophone(track: MediaStreamTrack): Promise<boolean> {
  if(deviceChanges.microphone.pending || getActiveCallInstance()?.getInputAudioTrack() !== track) return false;
  return changeCallDevice('microphone', appSettings.callDevices?.microphoneId || '');
}

// Optimistic: the generation covers every picker surface, so a late failure cannot roll back a newer selection.
// `getStream` may clear the requested id after falling back to the OS default; the cleared value becomes the confirmed one.
export async function changeCallDevice(kind: CallDeviceKind, deviceId: string): Promise<boolean> {
  const state = deviceChanges[kind];
  const settingKey = CALL_DEVICE_SETTING_KEYS[kind];
  if(!state.pending) state.confirmedId = appSettings.callDevices?.[settingKey] || '';

  const generation = ++state.generation;
  ++state.pending;
  setAppSettings('callDevices', settingKey, deviceId);

  try {
    const applied = await applyDeviceToActiveCall(kind, deviceId);
    if(generation !== state.generation || !applied) return false;
    state.confirmedId = appSettings.callDevices?.[settingKey] || '';
    return true;
  } catch(err) {
    if(generation !== state.generation) return false;
    setAppSettings('callDevices', settingKey, state.confirmedId);
    throw err;
  } finally {
    --state.pending;
  }
}
