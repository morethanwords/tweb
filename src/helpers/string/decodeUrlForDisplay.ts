import {tryDecodeURIComponent} from '@helpers/string/parseUriParams';
import {BLANK_CHARACTER_REG_EXP} from '@lib/richTextProcessor';

const ESCAPES_REG_EXP = /(?:%[\da-f]{2})+/gi;
const UNDRAWN_REG_EXP = new RegExp(BLANK_CHARACTER_REG_EXP.source, 'gu');

/**
 * An address as people read it, its escapes decoded (a run that is not UTF-8 stays as written) — but for the characters
 * it is not drawn as: an invisible one, a direction control among them, would change how the rest of it reads, and
 * blank space carries the rest of it out of sight. Those stay escaped.
 */
export default function decodeUrlForDisplay(url: string) {
  return url.replace(ESCAPES_REG_EXP, tryDecodeURIComponent).replace(UNDRAWN_REG_EXP, encodeURIComponent);
}
