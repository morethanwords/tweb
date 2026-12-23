import convertPunycode from '@vendor/convertPunycode';
import {normalizeUrlProtocol} from '@lib/richTextProcessor/matchUrlProtocol';
import LETTER_REG_EXP from '@helpers/string/letterRegExp';

// * the plain latin/non-latin split it (and Telegram for iOS) uses misses a mix of two non-latin
// * scripts — `пօчта.рф` is cyrillic with an armenian `օ` — and cries wolf on `例え.jp`,
// * so the scripts are resolved per label instead, following UTS #39.
// * this is a script-level heuristic, not a confusables table: same-script look-alikes
// * (`rnicrosoft.com`, `paypa1.com`) need a skeleton match the browser already does for us.

const RECOMMENDED_SCRIPTS = [
  'Latin', 'Cyrillic', 'Greek', 'Armenian', 'Hebrew', 'Arabic', 'Thaana',
  'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala',
  'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Georgian', 'Ethiopic', 'Khmer',
  'Han', 'Hiragana', 'Katakana', 'Hangul', 'Bopomofo'
] as const;

type Script = typeof RECOMMENDED_SCRIPTS[number];

const SCRIPT_REG_EXPS = RECOMMENDED_SCRIPTS.map((script) => [script, new RegExp(`\\p{Script=${script}}`, 'u')] as const);
const SCRIPTLESS_REG_EXP = /[\p{Script=Common}\p{Script=Inherited}]/u;

// These script combinations come from the UTS #39 Highly Restrictive profile for a single label.
const ALLOWED_SCRIPT_SETS: Script[][] = [
  ['Han', 'Hiragana', 'Katakana'],
  ['Han', 'Hangul'],
  ['Han', 'Bopomofo']
];

const LATIN_CONFUSABLE_SCRIPTS: Script[] = ['Cyrillic', 'Greek', 'Armenian'];

const scriptsCache: Map<string, Script> = new Map();
function getScript(char: string) {
  let script = scriptsCache.get(char);
  if(script === undefined) {
    if(scriptsCache.size > 1024) { // a tab open for days must not accumulate every letter it has seen
      scriptsCache.clear();
    }

    script = SCRIPT_REG_EXPS.find(([, regExp]) => regExp.test(char))?.[0] ?? null;
    scriptsCache.set(char, script);
  }

  return script;
}

function getLabelScripts(label: string) {
  const scripts: Set<Script> = new Set();
  for(const char of label) {
    if(!LETTER_REG_EXP.test(char) || SCRIPTLESS_REG_EXP.test(char)) {
      continue;
    }

    const script = getScript(char);
    if(!script) {
      return;
    }

    scripts.add(script);
  }

  return scripts;
}

export default function isSuspiciousUrl(url: string): boolean {
  url = normalizeUrlProtocol(url);

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch(e) {
    return true;
  }

  // `https://почта.рф@evil.com` opens evil.com; the part that reads like a host is just a login
  if(parsed.username || parsed.password) {
    return true;
  }

  let hostname: string;
  try {
    hostname = convertPunycode(parsed.hostname);
  } catch(e) {
    return true;
  }

  const labels = hostname.toLowerCase().split('.');
  if(labels.length > 1 && labels[0] === 'www') { // a latin `www.` on `www.почта.рф` is not a spoof
    labels.shift();
  }

  const domainScripts: Set<Script> = new Set();
  for(const label of labels) {
    const scripts = getLabelScripts(label);
    if(!scripts) {
      return true;
    }

    if(
      scripts.size > 1 &&
      !ALLOWED_SCRIPT_SETS.some((allowed) => Array.from(scripts).every((script) => allowed.includes(script)))
    ) {
      return true;
    }

    scripts.forEach((script) => domainScripts.add(script));
  }

  // every label is single-script on its own, but a cyrillic/greek/armenian label next to a latin
  // one is the classic whole-script homograph; `例え.jp` mixes scripts too and confuses nobody
  return domainScripts.has('Latin') && LATIN_CONFUSABLE_SCRIPTS.some((script) => domainScripts.has(script));
}
