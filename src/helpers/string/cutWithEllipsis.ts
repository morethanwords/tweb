/** `text` whole, or its first `length` characters and an ellipsis */
export default function cutWithEllipsis(text: string, length: number) {
  return text.length > length ? text.slice(0, length) + '…' : text;
}
