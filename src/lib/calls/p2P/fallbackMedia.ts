import createCanvasStream from '@helpers/canvas/createCanvasStream';

export function silence(audioContext: AudioContext) {
  const oscillator = audioContext.createOscillator();
  const destination = audioContext.createMediaStreamDestination();
  oscillator.connect(destination);
  oscillator.start();

  const track = destination.stream.getAudioTracks()[0];
  track.enabled = false;
  return new MediaStream([track]);
}

export function black({width, height}: {width: number, height: number}) {
  const stream = createCanvasStream({width, height});
  stream.getVideoTracks()[0].enabled = false;
  return stream;
}
