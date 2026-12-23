import simulateEvent from '@helpers/dom/dispatchEvent';

export default function stopTrack(track: MediaStreamTrack) {
  track.stop();
  simulateEvent(track, 'ended');
}

export function stopStreamTracks(stream: MediaStream | undefined) {
  stream?.getTracks().forEach((track) => {
    if(track.readyState !== 'ended') stopTrack(track);
  });
}
