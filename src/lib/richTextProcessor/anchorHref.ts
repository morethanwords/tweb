/** The address of a named target of a rich message (`textAnchor`), the way its links (`#name`) and the composer show it */
export default function anchorHref(name: string) {
  return `#${name}`;
}
