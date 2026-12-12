export function getCoverScale(width: number, height: number, boxWidth: number, boxHeight: number) {
  return Math.max(boxWidth / width, boxHeight / height);
}

export function placeAtMiddle(width: number, height: number, boxWidth: number, boxHeight: number, scale: number) {
  const placedWidth = width * scale, placedHeight = height * scale;
  return {x: (boxWidth - placedWidth) / 2, y: (boxHeight - placedHeight) / 2, width: placedWidth, height: placedHeight};
}

export function placeCoverAtMiddle(width: number, height: number, boxWidth: number, boxHeight: number) {
  const scale = getCoverScale(width, height, boxWidth, boxHeight);
  return {...placeAtMiddle(width, height, boxWidth, boxHeight, scale), scale};
}

export default function getCoverCrop(width: number, height: number, boxWidth: number, boxHeight: number) {
  const scale = getCoverScale(width, height, boxWidth, boxHeight);
  const cropWidth = Math.min(width, boxWidth / scale);
  const cropHeight = Math.min(height, boxHeight / scale);
  return {x: (width - cropWidth) / 2, y: (height - cropHeight) / 2, width: cropWidth, height: cropHeight, scale};
}
