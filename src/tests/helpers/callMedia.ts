export function makeStream(track: {kind: string}) {
  return {
    getTracks: () => [track],
    getAudioTracks: () => track.kind === 'audio' ? [track] : [],
    getVideoTracks: () => track.kind === 'video' ? [track] : []
  } as unknown as MediaStream;
}

export function makeSender(track: MediaStreamTrack) {
  const sender = {
    track,
    replaceTrack: vi.fn(async(newTrack: MediaStreamTrack) => {
      sender.track = newTrack;
    })
  };
  return sender;
}
