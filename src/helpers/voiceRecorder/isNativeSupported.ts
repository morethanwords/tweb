// Dependency-free so callers can branch on it without pulling in the recorder, the muxer or the worklet.

export default function isNativeVoiceRecorderSupported(): boolean {
  return typeof AudioEncoder !== 'undefined' &&
    typeof AudioData !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined' &&
    typeof AudioContext !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia;
}
