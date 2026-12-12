import {formatPhoneNumber} from '@helpers/formatPhoneNumber';
import I18n from '@lib/langPack';
import {HelpCountry} from '@layer';

// The prefix map inside formatPhoneNumber is built lazily ONCE from
// I18n.countriesList, so we must populate it before the very first call.
function installCountries(countries: HelpCountry[]) {
  I18n.countriesList.length = 0;
  I18n.countriesList.push(...countries);
}

function country(iso2: string, country_code: string, patterns: string[]): HelpCountry {
  return {
    _: 'help.country',
    pFlags: {},
    iso2,
    default_name: iso2,
    country_codes: [{
      _: 'help.countryCode',
      country_code,
      patterns
    }]
  };
}

describe('formatPhoneNumber', () => {
  beforeAll(() => {
    installCountries([
      country('JP', '81', ['XX XXXX XXXX']),
      country('ID', '62', ['XXX XXXXXXXX'])
    ]);
  });

  test('a fully-qualified number (with country code) is still detected and grouped', () => {
    const res = formatPhoneNumber('819012345678');
    expect(res.code.country_code).toBe('81');
    expect(res.country.iso2).toBe('JP');
  });

  test('an explicit "+" prefix still triggers country detection even with defaultCountryCode', () => {
    const res = formatPhoneNumber('+819012345678', {defaultCountryCode: '62'});
    expect(res.code.country_code).toBe('81');
  });

  test('national number without a country code is grouped under the viewer country, not misread as a foreign code (#30681)', () => {
    const res = formatPhoneNumber('8123456789', {defaultCountryCode: '62'});

    expect(res.code).toBeUndefined();
    expect(res.country.iso2).toBe('ID');
    expect(res.formatted).toBe('812 3456789');
  });

  test('a number that DOES start with the viewer country code keeps the "+" international grouping', () => {
    const res = formatPhoneNumber('6281234567', {defaultCountryCode: '62'});
    expect(res.code.country_code).toBe('62');
    expect(res.country.iso2).toBe('ID');
  });

  test('a genuinely foreign number is grouped under the viewer country without a false "+CC"', () => {
    const res = formatPhoneNumber('6281234567', {defaultCountryCode: '81'});
    expect(res.code).toBeUndefined();
    expect(res.country.iso2).toBe('JP');
  });

  test('backward compatible: without options, a "+"-less number is still parsed (unchanged behavior)', () => {
    // Callers formatting user.phone, including payments, rely on its country code being detected without a leading plus.
    const res = formatPhoneNumber('819012345678');
    expect(res.code.country_code).toBe('81');
  });
});
