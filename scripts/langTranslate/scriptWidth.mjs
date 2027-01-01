// Width in en of text in a script Roboto has no letters for.
import {createRequire} from 'node:module';
import {robotoRegular} from '../langShots/widthsFont.mjs';
import {measureEnExact} from '../langShots/widthsMeasure.mjs';
import {REPO_ROOT} from '../langShots/universe.mjs';

/*
 * `measureEn` counts a character Roboto lacks as 2 en, right for emoji; for a whole script that over-counts by
 * 30–130% (vowel signs, virama and ZWJ take no room). Such text is measured in Noto in headless Chromium: Sinhala and
 * Gurmukhi as the font shapes them, Arabic script as the sum of each letter's own (isolated) width, the widest a word can
 * get (shaped it is 25–40% narrower). `slack`: how far past a hard budget a text measured so is still only a warning.
 */
const SCRIPTS = {
  Sinh: {family: 'Noto Sans Sinhala', shaped: true, slack: 0.1},
  Guru: {family: 'Noto Sans Gurmukhi', shaped: true, slack: 0.1},
  Arab: {family: 'Noto Sans Arabic', shaped: false, slack: 0}
};

/** The share of a hard budget a text of `script` measured in the browser may pass it by and still only warn (at least 1 en when not 0). */
export const slackOf = (script) => SCRIPTS[script]?.slack ?? 0;

const isRunChar = (char) => /[\p{L}\p{M}\p{N}‌‍]/u.test(char) && !robotoRegular().advances.has(char.codePointAt(0));

/** Words of letters Roboto lacks; what is left is measured as `measureEn` measures it. */
export function scriptRuns(text) {
  const runs = [];
  let rest = '', run = '';
  for(const char of text) {
    if(isRunChar(char) || (run && /[‌‍]/.test(char))) {
      run += char;
      continue;
    }

    if(run) runs.push(run);
    run = '';
    rest += char;
  }

  if(run) runs.push(run);
  return {runs, rest};
}

export const hasScriptRuns = (text) => scriptRuns(text).runs.length > 0;

/** `text → en` for every text, the runs of `script` measured in its family in headless Chromium; undefined if it has none or the machine lacks the family. */
export async function measureScriptTexts(texts, script) {
  const {family, shaped} = SCRIPTS[script] ?? {};
  if(!family) return;
  const split = texts.map((text) => [text, scriptRuns(text)]).filter(([, parts]) => parts.runs.length);
  const words = [...new Set(split.flatMap(([, parts]) => parts.runs))];
  if(!words.length) return new Map();
  const {chromium} = createRequire(REPO_ROOT + '/package.json')('@playwright/test');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const widths = await page.evaluate(async({words, family, shaped}) => {
      await document.fonts.load(`100px "${family}"`, words.join(''));
      const context = document.createElement('canvas').getContext('2d');
      context.fontKerning = 'none';
      const measure = (font, word) => {
        context.font = font;
        return context.measureText(word).width;
      };
      // * a family the machine lacks measures as no family at all: then nothing is measured
      if(words.every((word) => measure(`100px "${family}"`, word) === measure('100px "tweb-no-such-family"', word))) return;
      const widthOf = (word) => shaped ? measure(`100px "${family}"`, word) : [...word].reduce((sum, char) => sum + measure(`100px "${family}"`, char), 0);
      return words.map((word) => widthOf(word) / 50);
    }, {words, family, shaped});
    if(!widths) return;
    const byWord = new Map(words.map((word, i) => [word, widths[i]]));
    return new Map(split.map(([text, {runs, rest}]) => [text, Math.round(measureEnExact(rest) + runs.reduce((sum, word) => sum + byWord.get(word), 0))]));
  } finally {
    await browser.close();
  }
}
