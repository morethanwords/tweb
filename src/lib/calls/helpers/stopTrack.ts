import simulateEvent from '@helpers/dom/dispatchEvent';

export default function stopTrack(track: MediaStreamTrack) {
  track.stop();
  simulateEvent(track, 'ended');
}

/** Stop every track of `stream` not ended yet; nothing for no stream. */
export function stopStreamTracks(stream: MediaStream | undefined) {
  stream?.getTracks().forEach((track) => {
    if(track.readyState !== 'ended') stopTrack(track);
  });
}
