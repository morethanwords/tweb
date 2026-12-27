/** The first `length` UTF-16 units, less one where the cut would leave half a character: it shows as � and cannot be sent */
export default function sliceStart(str: string, length: number) {
  return str.slice(0, length).replace(/[\ud800-\udbff]$/, '');
}
