import {robotoRegular} from './widthsFont.mjs';

/*
 * The width of a string in en (half an em of Roboto Regular): advances are summed with the standard ligatures and
 * without kerning, the sum is rounded to the nearest en, a character the font lacks is 2 en, markup is not counted,
 * and a placeholder is as wide as the longest value it is likely to get. Every budget of langWidths.json was counted by
 * these rules: a change of one wants the file made anew.
 */
// * 10 en; a little under, for several in a text are summed before they are rounded
const NAME_EN = 9.935;
const NUMBER = '9 999';
const MISSING_EN = 2;
// * full Roboto draws these with another glyph's advance; the subsets the app ships leave them out
const ALIASES = new Map([[0x2011, 0x2d], [0x09, 0x20]]);
const PLACEHOLDER = /%%|%(?:\d+\$)?(?:[s@]|(d|\.\d+f))|\{[A-Za-z_]\w*\}|\bun\d\b/g;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const TAG = /<\/?[a-zA-Z][^<>]*>/g;

function sumEn(text) {
  const {advances, ligatures} = robotoRegular();
  let en = 0;
  for(let i = 0; i < text.length;) {
    let matched;
    if(text[i] === 'f') {
      for(const length of [3, 2]) {
        const advance = ligatures.get(text.slice(i, i + length));
        if(advance !== undefined) {
          en += advance * 2;
          i += length;
          matched = true;
          break;
        }
      }
    }

    if(matched) continue;
    const code = text.codePointAt(i);
    i += code > 0xffff ? 2 : 1;
    if(code === 0x0a || code === 0x0d) continue;
    const advance = advances.get(ALIASES.get(code) ?? code);
    en += advance === undefined ? MISSING_EN : advance * 2;
  }

  return en;
}

const withoutMarkup = (text) => text.replace(LINK, '$1').replace(/\*\*/g, '').replace(TAG, '');

/** The unrounded width, for comparing fonts and slots; `measureEn` is what a budget is checked against. */
export function measureEnExact(text) {
  const plain = withoutMarkup(text);
  let en = 0, last = 0;
  for(const match of plain.matchAll(PLACEHOLDER)) {
    en += sumEn(plain.slice(last, match.index));
    last = match.index + match[0].length;
    en += match[0] === '%%' ? sumEn('%') : (match[1] ? sumEn(NUMBER) : NAME_EN);
  }

  return en + sumEn(plain.slice(last));
}

export const measureEn = (text) => Math.round(measureEnExact(text));

/** What a value draws when nothing is put into it; nothing for a value with placeholders. */
export function literalText(value) {
  const plain = withoutMarkup(value);
  for(const match of plain.matchAll(PLACEHOLDER)) {
    if(match[0] !== '%%') return;
  }

  return plain.replace(/%%/g, '%');
}
