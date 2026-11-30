import {preloadNoiseSuppression} from '@lib/calls/noiseSuppression/noiseSuppression';
import {preloadOpusDredWorker} from '@lib/calls/opusDred/opusDredCall';

/**
 * Starts loading what a call about to start takes — RNNoise's model, libopus
 * with DRED and its weights, in a worker started for it — as an incoming call
 * or invitation rings, as the user starts or joins one, so that the call need
 * not wait for them.
 */
export default function preloadCallAssets() {
  preloadNoiseSuppression();
  preloadOpusDredWorker();
}
