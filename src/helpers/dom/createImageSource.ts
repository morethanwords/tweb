import {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';

export default async function createImageSource(url: string) {
  const img = new Image();
  await renderImageFromUrlPromise(img, url);
  return img;
}
