/** Calls `callback` once, at the image's next `load` or `error` */
export default function onImageSettled(image: HTMLImageElement, callback: (loaded: boolean) => void) {
  const onSettled = (e: Event) => {
    image.removeEventListener('load', onSettled);
    image.removeEventListener('error', onSettled);
    callback(e.type === 'load');
  };

  image.addEventListener('load', onSettled);
  image.addEventListener('error', onSettled);
}
