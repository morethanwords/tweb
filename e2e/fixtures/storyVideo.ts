import {BufferTarget, CanvasSource, Output, WebMOutputFormat} from 'mediabunny';
import readBlobAsDataURL from '@helpers/blob/readBlobAsDataURL';

// Use explicit frame times so holding to seek works without recording in real time.
export async function storyVideo(canvas: HTMLCanvasElement, duration: number) {
  const target = new BufferTarget();
  const output = new Output({format: new WebMOutputFormat(), target});
  const source = new CanvasSource(canvas, {codec: 'vp8', bitrate: 250_000});
  output.addVideoTrack(source);
  await output.start();
  const context = canvas.getContext('2d');
  for(let frame = 0; frame < duration * 4; ++frame) {
    context!.fillStyle = '#ffdb99';
    context!.beginPath();
    context!.arc(420, 400 + frame, 48, 0, Math.PI * 2);
    context!.fill();
    await source.add(frame / 4, .25);
  }
  await output.finalize();
  const blob = new Blob([target.buffer!], {type: 'video/webm'});
  return {url: await readBlobAsDataURL(blob), size: blob.size};
}
