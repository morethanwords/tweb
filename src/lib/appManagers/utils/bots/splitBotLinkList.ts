/**
 * A list a bot's link gives (`?startattach&choose=users+bots`, `?startgroup&admin=pin_messages+ban_users`): joined by
 * `+`, which a link's query reads as a space - tdesktop splits it on the space. Both are taken, as a link parsed
 * without decoding keeps the `+`.
 */
export default function splitBotLinkList(value: string) {
  return value.split(/[+ ]/);
}
