export default function getMicrophoneConstraints(microphoneId?: string): true | MediaTrackConstraints {
  return microphoneId ? {deviceId: {exact: microphoneId}} : true;
}
