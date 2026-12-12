// setParameters must not overlap on one sender: callers serialize.
export default async function updateSenderParameters(
  sender: RTCRtpSender | undefined,
  update: (parameters: RTCRtpSendParameters) => boolean
): Promise<boolean> {
  if(!sender || typeof(sender.getParameters) !== 'function') {
    return false;
  }

  const parameters = sender.getParameters();
  if(!update(parameters)) {
    return false;
  }

  await sender.setParameters(parameters);
  return true;
}

/** Keeps resolution and gives up frame rate under congestion so shared text stays legible (native: MAINTAIN_RESOLUTION). */
export function preferScreencastResolution(parameters: RTCRtpSendParameters) {
  if(parameters.degradationPreference === 'maintain-resolution') {
    return false;
  }

  parameters.degradationPreference = 'maintain-resolution';
  return true;
}
