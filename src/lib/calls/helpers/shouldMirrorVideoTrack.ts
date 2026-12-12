// Front/unspecified-facing tracks mirror (selfie), rear-facing do not, nor does screen capture (`displaySurface`; it has no
// facingMode and would fall to the mirror default and reverse text). getSettings throws on some older Safari: err toward mirroring.
export default function shouldMirrorVideoTrack(track: MediaStreamTrack | undefined | null): boolean {
  if(!track || track.kind !== 'video') return false;

  let facingMode: string | undefined;
  try {
    const settings = track.getSettings();
    if((settings as {displaySurface?: string})?.displaySurface) return false;
    facingMode = settings?.facingMode;
  } catch(_) {}

  // iOS Safari leaves `facingMode` empty for a camera opened by exact deviceId (the device picker, an in-call swap):
  // recover it from getCapabilities()…
  if(!facingMode) {
    try {
      facingMode = track.getCapabilities?.()?.facingMode?.[0];
    } catch(_) {}
  }

  // …then from the label (iOS "Back Camera", Android "facing back"); desktop webcams advertise none and keep the mirror default.
  if(!facingMode && /\b(back|rear)\b/i.test(track.label || '')) return false;

  return facingMode !== 'environment';
}
