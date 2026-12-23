import IS_RTP_SCRIPT_TRANSFORM_SUPPORTED from '@environment/rtpScriptTransformSupport';

const IS_CONFERENCE_CALL_ENABLED = true;

// RTCRtpScriptTransform is the only thing that encrypts frames in the media path: a browser without it must not join a call labelled end-to-end encrypted.
const IS_CONFERENCE_CALL_SUPPORTED = IS_CONFERENCE_CALL_ENABLED && IS_RTP_SCRIPT_TRANSFORM_SUPPORTED;

export default IS_CONFERENCE_CALL_SUPPORTED;
