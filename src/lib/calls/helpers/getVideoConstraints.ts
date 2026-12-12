import {appSettings} from '@stores/appSettings';

// `ideal`, not `min`: `min` with `deviceId.exact` is a hard OverconstrainedError when the camera lacks that mode.
export default function getVideoConstraints(deviceId?: string): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    width: {ideal: 1280, max: 1920},
    height: {ideal: 720, max: 1080},
    frameRate: {ideal: 30, max: 30}
  };

  const id = deviceId ?? appSettings.callDevices?.cameraId;
  if(id) {
    constraints.deviceId = {exact: id};
  }

  return constraints;
}
