/**
 * @returns duration in ms
 */
export default function getGifDuration(image: HTMLImageElement) {
  const src = image.src;

  return fetch(src)
  .then((response) => response.arrayBuffer())
  .then((arrayBuffer) => {
    const d = new Uint8Array(arrayBuffer);
    let duration = 0;
    for(let i = 0, length = d.length; i < length; ++i) {
      if(d[i] == 0x21 &&
       d[i + 1] == 0xF9 &&
       d[i + 2] == 0x04 &&
       d[i + 7] == 0x00) {
        const delay = (d[i + 5] << 8) | (d[i + 4] & 0xFF);

        duration += delay < 2 ? 10 : delay;
      }
    }

    return duration / 1000;
  });
}
