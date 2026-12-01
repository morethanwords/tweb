/** A <video> in a container on the page, for a VideoPlayer to be made over */
export function mountVideo() {
  const container = document.createElement('div');
  const video = document.createElement('video');
  container.append(video);
  document.body.append(container);
  return {container, video};
}
