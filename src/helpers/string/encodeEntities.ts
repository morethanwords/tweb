const ENTITIES: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'};
const escapeWith = (pattern: RegExp) => (value: string) => value.replace(pattern, (char) => ENTITIES[char]);

/** `&`, `<` and `>` as entities: text that goes between tags */
export const escapeHtmlText = escapeWith(/[&<>]/g);
/** `&`, `<`, `>` and `"` as entities: an attribute's value between double quotes */
export const escapeHtmlAttribute = escapeWith(/[&<>"]/g);
/** `&` and `"` alone as entities: an attribute's value between double quotes, its angle brackets as they are */
export const escapeHtmlQuotes = escapeWith(/[&"]/g);

/** `escapeHtmlText`, and every character but printable ASCII as a numeric entity (escaped first: their `&` stays) */
export default function encodeEntities(value: string) {
  return escapeHtmlText(value).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, (value) => {
    const hi = value.charCodeAt(0);
    const low = value.charCodeAt(1);
    return '&#' + (((hi - 0xD800) * 0x400) + (low - 0xDC00) + 0x10000) + ';';
  }).replace(/([^\#-~| |!])/g, (value) => { // non-alphanumeric
    return '&#' + value.charCodeAt(0) + ';';
  });
}
