export default function buildURLHash(str: string) {
  return '#' + encodeURIComponent(str);
}
