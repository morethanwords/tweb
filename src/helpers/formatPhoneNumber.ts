import {HelpCountry, HelpCountryCode} from '@layer';
import I18n from '@lib/langPack';

type PrefixCountry = {country: HelpCountry, code: HelpCountryCode};
const prefixes: Map<string, PrefixCountry> = new Map();
const byCountryCode: Map<string, PrefixCountry> = new Map();
let maxPrefixLength = 0;
const setPrefix = (country: HelpCountry, code: HelpCountryCode, prefix: string = '') => {
  prefix = code.country_code + prefix;
  maxPrefixLength = Math.max(maxPrefixLength, prefix.length);
  prefixes.set(prefix, {country, code});
  if(!byCountryCode.has(code.country_code)) {
    byCountryCode.set(code.country_code, {country, code});
  }
};

// Group the raw digits `str` according to `code`'s national patterns.
// When `national` is true, `str` is the significant (national) number alone and the
// country code is NOT prepended to the result; otherwise `str` is expected to start
// with the country code (the international form), which is kept in the output.
function applyPattern(code: HelpCountryCode, str: string, national: boolean) {
  const patterns = code.patterns || [];
  const searchForPattern = national ? str : str.slice(code.country_code.length);
  let pattern = '', mostMatchedPatternMatches = 0, mostMatchedPattern = '';
  for(let i = patterns.length - 1; i >= 0; --i) {
    pattern = patterns[i];

    const _pattern = pattern.replace(/ /g, '');
    let patternMatches = 0;
    for(let k = 0, length = Math.min(searchForPattern.length, _pattern.length); k < length; ++k) {
      if(searchForPattern[k] === _pattern[k]) {
        patternMatches += 1.01;
      } else if(_pattern[k] === 'X') {
        ++patternMatches;
      } else {
        patternMatches = 0;
        break;
      }
    }

    if(patternMatches > mostMatchedPatternMatches) {
      mostMatchedPatternMatches = patternMatches;
      mostMatchedPattern = pattern;
    }
  }

  pattern = mostMatchedPattern || pattern;
  pattern = pattern.replace(/\d/g, 'X');

  if(!national) {
    pattern = code.country_code + ' ' + pattern;
  }

  pattern.split('').forEach((symbol, idx) => {
    if(symbol === ' ' && str[idx] !== ' ' && str.length > idx) {
      str = str.slice(0, idx) + ' ' + str.slice(idx);
    }
  });

  let leftPattern = pattern && pattern.length > str.length ? pattern.slice(str.length) : '';
  if(leftPattern) {
    leftPattern = leftPattern.replace(/X/g, '‒');
  }

  return {formatted: str, leftPattern};
}

export function formatPhoneNumber(originalStr: string, options?: {
  // The viewer's country calling code (digits only). An input with no '+' whose digits do not start with it is a
  // national number of the viewer's country, as on Android; `code` is then returned undefined, so the caller omits '+'.
  defaultCountryCode?: string
}): {
  formatted: string,
  country: HelpCountry,
  code: HelpCountryCode,
  leftPattern: string
} {
  originalStr = originalStr || '';

  if(!prefixes.size) {
    I18n.countriesList.forEach((country) => {
      country.country_codes.forEach((code) => {
        if(code.prefixes) {
          code.prefixes.forEach((prefix) => {
            setPrefix(country, code, prefix);
          });
        } else {
          setPrefix(country, code);
        }
      });
    });
  }

  const str = originalStr.replace(/\D/g, '');

  const defaultCountryCode = options?.defaultCountryCode;
  if(defaultCountryCode && !originalStr.trimStart().startsWith('+') && !str.startsWith(defaultCountryCode)) {
    const prefixCountry = byCountryCode.get(defaultCountryCode);
    if(prefixCountry) {
      const {formatted, leftPattern} = applyPattern(prefixCountry.code, str, true);
      return {formatted, country: prefixCountry.country, code: undefined, leftPattern};
    }

    return {formatted: str, country: undefined, code: undefined, leftPattern: ''};
  }

  const phoneCode = str.slice(0, maxPrefixLength);

  let prefixCountry: PrefixCountry;
  for(let i = phoneCode.length - 1; i >= 0; --i) {
    prefixCountry = prefixes.get(phoneCode.slice(0, i + 1));
    if(prefixCountry) {
      break;
    }
  }

  if(!prefixCountry) {
    return {formatted: str, country: undefined, code: undefined, leftPattern: ''};
  }

  const country = prefixCountry.country;
  const {formatted, leftPattern} = applyPattern(prefixCountry.code, str, false);
  return {formatted, country, code: prefixCountry.code, leftPattern};
}
