// Whether a call's encoded frames can be reached: an RTCRtpScriptTransform runs a worker on them, what conference
// encryption (conferenceCallSupport.ts) and Opus DRED (lib/calls/opusDred) are made of.
const IS_RTP_SCRIPT_TRANSFORM_SUPPORTED =
  typeof (globalThis as {RTCRtpScriptTransform?: unknown}).RTCRtpScriptTransform === 'function';

export default IS_RTP_SCRIPT_TRANSFORM_SUPPORTED;
