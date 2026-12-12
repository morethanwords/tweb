/** Joined by `+`, which a link's query reads as a space (tdesktop splits on the space): both are taken, as a link parsed without decoding keeps the `+` */
export default function splitBotLinkList(value: string) {
  return value.split(/[+ ]/);
}
