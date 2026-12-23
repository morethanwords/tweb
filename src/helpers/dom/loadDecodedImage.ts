export default async function loadDecodedImage(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}
