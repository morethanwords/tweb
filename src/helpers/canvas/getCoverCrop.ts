/**
 * How many of a `boxWidth`×`boxHeight` box's units one of a `width`×`height` picture's takes when it covers the box, as
 * `object-fit: cover` lays it out
 */
export function getCoverScale(width: number, height: number, boxWidth: number, boxHeight: number) {
  return Math.max(boxWidth / width, boxHeight / height);
}

/**
 * Where a `width`×`height` picture drawn `scale` times its size stands in a `boxWidth`×`boxHeight` box when it is placed
 * at the box's middle (object-position's default), in the box's units
 */
export function placeAtMiddle(width: number, height: number, boxWidth: number, boxHeight: number, scale: number) {
  const placedWidth = width * scale, placedHeight = height * scale;
  return {x: (boxWidth - placedWidth) / 2, y: (boxHeight - placedHeight) / 2, width: placedWidth, height: placedHeight};
}

/** Where a `width`×`height` picture stands in a `boxWidth`×`boxHeight` box when it covers it at the middle, and its `scale` */
export function placeCoverAtMiddle(width: number, height: number, boxWidth: number, boxHeight: number) {
  const scale = getCoverScale(width, height, boxWidth, boxHeight);
  return {...placeAtMiddle(width, height, boxWidth, boxHeight, scale), scale};
}

/**
 * The part of a `width`×`height` picture a `boxWidth`×`boxHeight` box shows of it as `object-fit: cover` does - the
 * middle of it, in the picture's own units - and how many of the box's units one of the picture's takes (`scale`)
 */
export default function getCoverCrop(width: number, height: number, boxWidth: number, boxHeight: number) {
  const scale = getCoverScale(width, height, boxWidth, boxHeight);
  const cropWidth = Math.min(width, boxWidth / scale);
  const cropHeight = Math.min(height, boxHeight / scale);
  return {x: (width - cropWidth) / 2, y: (height - cropHeight) / 2, width: cropWidth, height: cropHeight, scale};
}
