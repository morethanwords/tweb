// * the low four bits of a digit of each of these blocks are the digit; one character for one, so a caret stays
const toAsciiDigit = (char: string) => '' + (char.charCodeAt(0) & 0xF);

/** The full-width digits a Japanese keyboard types, as ASCII ones */
export function fixBuggedNumbers(str: string) {
  return str.replace(/[０-９]/g, toAsciiDigit);
}

/** The digits of any keyboard, Arabic and Persian ones too, as ASCII ones: a phone number and a code (Telegram for iOS) */
export function fixLocalDigits(str: string) {
  return str.replace(/[０-９٠-٩۰-۹]/g, toAsciiDigit);
}
