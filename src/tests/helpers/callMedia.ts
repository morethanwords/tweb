/** A stream of one track, as getUserMedia hands one: the track is among the tracks of its kind */
export function makeStream(track: {kind: string}) {
  return {
    getTracks: () => [track],
    getAudioTracks: () => track.kind === 'audio' ? [track] : [],
    getVideoTracks: () => track.kind === 'video' ? [track] : []
  } as unknown as MediaStream;
}

/** A sender whose `replaceTrack` puts the new track on it, as an RTCRtpSender's does */
export function makeSender(track: MediaStreamTrack) {
  const sender = {
    track,
    replaceTrack: vi.fn(async(newTrack: MediaStreamTrack) => {
      sender.track = newTrack;
    })
  };
  return sender;
}
