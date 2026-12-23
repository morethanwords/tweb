export function mountVideo() {
  const container = document.createElement('div');
  const video = document.createElement('video');
  container.append(video);
  document.body.append(container);
  return {container, video};
}
