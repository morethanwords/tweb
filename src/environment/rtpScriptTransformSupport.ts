const IS_RTP_SCRIPT_TRANSFORM_SUPPORTED =
  typeof (globalThis as {RTCRtpScriptTransform?: unknown}).RTCRtpScriptTransform === 'function';

export default IS_RTP_SCRIPT_TRANSFORM_SUPPORTED;
