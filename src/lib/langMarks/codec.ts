/*
 * Key marks for `?langMarks=1`: every formatted string is wrapped as START code … END code, where code is the key's
 * id and the plural form in base 3 (U+206C–U+206E) closed by U+206F. The six characters are the deprecated format controls U+206A–U+206F: BMP,
 * default-ignorable (drawn as nothing, no font fallback), Script=Common (no shaping run split), Bidi=BN, transparent
 * to Arabic joining, and Line_Break=CM — UAX #14 folds them into the character before them, so a line breaks where it
 * did without them (unlike U+2060/U+FEFF/U+200B, which forbid or add a break, or ZWJ/ZWNJ, which shape).
 */

export const MARK_START = '⁪';
export const MARK_END = '⁫';
const DIGIT_BASE = 0x206C;
const CODE_END = '\u206F';
const MARK_CHARS = /[⁪-⁯]/;
const MARK_CHARS_GLOBAL = /[⁪-⁯]/g;

export const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'] as const;
export type PluralForm = typeof PLURAL_FORMS[number];
const FORMS_COUNT = PLURAL_FORMS.length + 1;

export type LangMark = {
  kind: 'start' | 'end',
  key: string,
  form?: PluralForm,
  code: number,
  // * where the mark starts in the string and how many characters it takes
  index: number,
  length: number
};

const keys: string[] = [];
const ids: Map<string, number> = new Map();

// * base 3 and an end of its own: a code cut short (a string sliced through it) is no code, never another, shorter one
function encodeNumber(n: number) {
  let out = '';
  do {
    out = String.fromCharCode(DIGIT_BASE + n % 3) + out;
    n = Math.floor(n / 3);
  } while(n);
  return out + CODE_END;
}

function encode(key: string, form?: string) {
  let id = ids.get(key);
  if(id === undefined) {
    ids.set(key, id = keys.length);
    keys.push(key);
  }

  return encodeNumber(id * FORMS_COUNT + (form ? PLURAL_FORMS.indexOf(form as PluralForm) + 1 : 0));
}

export function markString(key: string, form: string | undefined, text: string) {
  const code = encode(key, form);
  return MARK_START + code + text + MARK_END + code;
}

/*
 * The marks go into the strings at the edges, past their joining whitespace: a mark of its own is a node of its own,
 * which a flex row lays out as an item (one more gap), and which hides that whitespace from isolateUntranslated
 */
export function markParts<T>(key: string, form: string | undefined, parts: T[]): (T | string)[] {
  const code = encode(key, form);
  const out: (T | string)[] = [...parts];
  const first = out[0];
  if(typeof(first) === 'string') {
    const space = first.length - first.trimStart().length;
    out[0] = first.slice(0, space) + MARK_START + code + first.slice(space);
  } else {
    out.unshift(MARK_START + code);
  }

  const last = out[out.length - 1] as T | string;
  if(typeof(last) === 'string') {
    const end = last.trimEnd().length;
    out[out.length - 1] = last.slice(0, end) + MARK_END + code + last.slice(end);
  } else {
    out.push(MARK_END + code);
  }

  return out;
}

export function hasMarks(s: string) {
  return MARK_CHARS.test(s);
}

export function stripMarks(s: string) {
  return s.replace(MARK_CHARS_GLOBAL, '');
}

// * the mark at `index`, if one starts there; its code may be cut off by whoever sliced the string, then it is no mark
export function readMark(s: string, index: number): LangMark | undefined {
  const char = s[index];
  if(char !== MARK_START && char !== MARK_END) {
    return;
  }

  let code = 0, i = index + 1;
  for(let digit: number; i < s.length && (digit = s.charCodeAt(i) - DIGIT_BASE) >= 0 && digit < 3; ++i) {
    code = code * 3 + digit;
  }

  const key = keys[Math.floor(code / FORMS_COUNT)];
  if(i === index + 1 || s[i] !== CODE_END || key === undefined) {
    return;
  }

  ++i;

  const formIndex = code % FORMS_COUNT;
  return {
    kind: char === MARK_START ? 'start' : 'end',
    key,
    form: formIndex ? PLURAL_FORMS[formIndex - 1] : undefined,
    code,
    index,
    length: i - index
  };
}

export function readMarks(s: string) {
  const marks: LangMark[] = [];
  for(let i = 0; i < s.length; ++i) {
    if(s[i] !== MARK_START && s[i] !== MARK_END) continue;
    const mark = readMark(s, i);
    if(mark) {
      marks.push(mark);
      i += mark.length - 1;
    }
  }

  return marks;
}

// * the plain strings that are an address: marking one would break the link it ends up in
export function isUnmarkedKey(value: string) {
  return value.startsWith('http');
}
