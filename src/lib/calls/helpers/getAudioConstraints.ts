import constraintSupported, {MyMediaTrackSupportedConstraints} from '@environment/constraintSupport';
import {shouldUseBrowserNoiseSuppression} from '@lib/calls/noiseSuppression/noiseSuppression';
import {appSettings} from '@stores/appSettings';

// Echo cancellation and auto gain stay always-on: no switch exists, and disabling either wrecks the call for the remote side.
export default function getAudioConstraints(deviceId?: string): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    channelCount: 2
  };

  const desirable: (keyof MyMediaTrackSupportedConstraints)[] = [
    'echoCancellation',
    'autoGainControl'
  ];

  desirable.forEach((constraint) => {
    if(constraintSupported(constraint)) {
      // @ts-ignore
      constraints[constraint] = true;
    }
  });

  if(constraintSupported('noiseSuppression')) {
    constraints.noiseSuppression = shouldUseBrowserNoiseSuppression();
  }

  const id = deviceId ?? appSettings.callDevices?.microphoneId;
  if(id) {
    constraints.deviceId = {exact: id};
  }

  return constraints;
}
