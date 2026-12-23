export default function getCommonPrefixLength(left: string, right: string) {
  const length = Math.min(left.length, right.length);
  let index = 0;
  while(index < length && left.charCodeAt(index) === right.charCodeAt(index)) ++index;
  return index;
}
