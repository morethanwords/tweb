/**
 * What Opus DRED needs in a call: libopus with DRED (src/vendor/opus-dred,
 * compiled once per tab) and its neural weights, loaded when a call is about
 * to start. The weights are the bytes tgcalls pins (group/GroupOpusDred.h:
 * the blob of libopus 1.6.1), checked by size and SHA-256 before any call gets
 * them: a blob of another Opus release does not fit the library.
 *
 * A group call waits for them a while as it starts (waitOpusDredAssets) and
 * starts without DRED past that, while the download goes on for the next
 * call; once a call has waited in vain, later calls of the tab do not wait.
 * A 1:1 call never waits: it takes them if they are in.
 */
import IS_WEB_ASSEMBLY_BASELINE_SUPPORTED from '@environment/webAssemblyBaselineSupport';
import IS_WEB_ASSEMBLY_SIMD_SUPPORTED from '@environment/webAssemblySimdSupport';
import IS_RTP_SCRIPT_TRANSFORM_SUPPORTED from '@environment/rtpScriptTransformSupport';
import fetchArrayBuffer from '@helpers/fetchArrayBuffer';
import withTimeout from '@helpers/schedulers/withTimeout';
import bytesToHex from '@helpers/bytes/bytesToHex';
import {logger} from '@lib/logger';
import opusWasmUrl from '@vendor/opus-dred/opus.wasm?url';
import opusNoSimdWasmUrl from '@vendor/opus-dred/opus.nosimd.wasm?url';
import opusWeightsUrl from '@vendor/opus-dred/weights.bin?url';

export const OPUS_DNN_WEIGHTS_SIZE = 1998208;
export const OPUS_DNN_WEIGHTS_SHA256 = 'f4aed08a74ad36089194989e17514f0d9cd17ecde4d5c866470ea764387a84c8';
/** iOS's wait for the weights as a group call starts. */
export const OPUS_DRED_ASSETS_WAIT_MS = 4000;

export type OpusDredAssets = {
  module: WebAssembly.Module,
  weights: ArrayBuffer
};

/**
 * Whether calls can have DRED here: the library runs, and a call's frames can
 * be reached (RTCRtpScriptTransform).
 */
export const IS_OPUS_DRED_SUPPORTED = IS_WEB_ASSEMBLY_BASELINE_SUPPORTED && IS_RTP_SCRIPT_TRANSFORM_SUPPORTED;

const log = logger('OPUS-DRED');
let assetsPromise: Promise<OpusDredAssets>;
let assets: OpusDredAssets;
let waitedInVain = false;

async function load(): Promise<OpusDredAssets> {
  const [module, weights] = await Promise.all([
    fetchArrayBuffer(IS_WEB_ASSEMBLY_SIMD_SUPPORTED ? opusWasmUrl : opusNoSimdWasmUrl).then((bytes) => WebAssembly.compile(bytes)),
    fetchArrayBuffer(opusWeightsUrl)
  ]);

  if(weights.byteLength !== OPUS_DNN_WEIGHTS_SIZE) {
    throw new Error(`the Opus weights are ${weights.byteLength} bytes, not ${OPUS_DNN_WEIGHTS_SIZE}`);
  }

  const digest = bytesToHex(new Uint8Array(await crypto.subtle.digest('SHA-256', weights)));
  if(digest !== OPUS_DNN_WEIGHTS_SHA256) {
    throw new Error(`the Opus weights do not match: sha256 ${digest}`);
  }

  return {module, weights};
}

/** Starts loading them (once a tab; again after a failure), and their promise. */
export function loadOpusDredAssets() {
  if(!IS_OPUS_DRED_SUPPORTED) {
    return Promise.reject(new Error('Opus DRED is not supported here'));
  }

  return assetsPromise ??= load().then((loaded) => {
    return assets = loaded;
  }, (err) => {
    assetsPromise = undefined;
    log.warn('loading failed', err);
    throw err;
  });
}

/** The assets if they are in, without waiting: a 1:1 call's. */
export function getLoadedOpusDredAssets() {
  return assets;
}

/**
 * A group call's: the assets if they come within OPUS_DRED_ASSETS_WAIT_MS,
 * undefined otherwise (the download goes on for the next call). After a wait
 * in vain, later calls of this tab take them only if they are in.
 */
export async function waitOpusDredAssets(): Promise<OpusDredAssets | undefined> {
  if(assets || !IS_OPUS_DRED_SUPPORTED) {
    return assets;
  }

  const promise = loadOpusDredAssets().catch((): undefined => undefined);
  if(waitedInVain) {
    return;
  }

  const timedOut = Symbol();
  const loaded = await withTimeout(promise, OPUS_DRED_ASSETS_WAIT_MS, timedOut);
  if(loaded === timedOut) {
    waitedInVain = true;
    log.warn(`not loaded within ${OPUS_DRED_ASSETS_WAIT_MS} ms: this call starts without DRED`);
    return;
  }

  return loaded;
}
