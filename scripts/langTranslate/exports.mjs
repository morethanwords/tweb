// The texts of webk as https://translations.telegram.org gives them to anyone, no account asked.
import {englishForms, parseExportStrings} from './source.mjs';

export const PLATFORM = 'https://translations.telegram.org';
export const PACK = 'webk';

const MAX_TRIES = 6;
const RETRY_AFTER = 5;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A request answered: 429, the platform's own failures (5xx) and a broken connection are waited out. */
export async function request(pathname, init) {
  for(let attempt = 1; ; ++attempt) {
    let response;
    try {
      response = await fetch(PLATFORM + pathname, init);
    } catch(err) {
      if(attempt === MAX_TRIES) throw err;
    }

    if(response && ((response.status !== 429 && response.status < 500) || attempt === MAX_TRIES)) return response;
    await sleep((Number(response?.headers.get('retry-after')) || RETRY_AFTER) * 1000);
  }
}

/** The export of a language as the platform writes it: its draft, or with `live` what users get. */
export async function readExport(lang, {live = false} = {}) {
  const pathname = `/${lang}/${PACK}/export${live ? '?mode=prod' : ''}`;
  const response = await request(pathname);
  if(!response.ok) throw new Error(`${pathname}: HTTP ${response.status}`);
  return response.text();
}

/** {key: text | forms} of a language. An accepted write is in it up to a minute later. */
export async function readTexts(lang, options) {
  const strings = parseExportStrings(await readExport(lang, options));
  if(lang === 'en') for(const key in strings) strings[key] = englishForms(strings[key]);
  return strings;
}

/** The draft with the texts that are empty on purpose, which the live export alone tells: a language may have no word for "at". */
export async function readDraft(lang) {
  const [draft, live] = await Promise.all([readTexts(lang), readTexts(lang, {live: true})]);
  for(const key in live) if(live[key] === '') draft[key] ??= '';
  return draft;
}
