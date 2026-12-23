/** Follows tdesktop's ParseInlineBotQuery (chat_helpers/message_field.cpp). */
export default function matchInlineBotQuery(value: string) {
  return value.match(/^@([a-zA-Z\d_]{3,32})\s/);
}
