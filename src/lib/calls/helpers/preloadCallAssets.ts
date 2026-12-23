import {preloadNoiseSuppression} from '@lib/calls/noiseSuppression/noiseSuppression';
import {preloadOpusDredWorker} from '@lib/calls/opusDred/opusDredCall';

export default function preloadCallAssets() {
  preloadNoiseSuppression();
  preloadOpusDredWorker();
}
