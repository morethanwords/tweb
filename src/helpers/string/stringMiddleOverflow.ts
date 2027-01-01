import {splitGraphemesPlain} from '@lib/richTextProcessor/graphemes';

export default function stringMiddleOverflow(str: string, maxLength: number) {
  if(str.length <= maxLength) {
    return str;
  }

  const ellipsis = '...';
  const budget = Math.max(0, maxLength - ellipsis.length);
  let tailLength = budget >> 1;
  let headLength = budget - tailLength;
  if(!budget || /^[\x20-\x7e]+$/.test(str)) {
    return str.slice(0, headLength) + ellipsis + str.slice(str.length - tailLength);
  }

  const parts = splitGraphemesPlain(str);
  if(parts[0].length > headLength && parts[parts.length - 1].length > tailLength) {
    headLength = parts[0].length <= budget ? budget : 0;
    tailLength = budget - headLength;
  }

  let head = '';
  let tail = '';
  for(const part of parts) {
    if(head.length + part.length > headLength) break;
    head += part;
  }
  for(let i = parts.length - 1; i >= 0; --i) {
    if(tail.length + parts[i].length > tailLength) break;
    tail = parts[i] + tail;
  }

  return head + ellipsis + tail;
}
