import cardFormattingPatterns from '@helpers/cards/cardFormattingPatterns';
import formatValueByPattern from '@helpers/cards/formatValueByPattern';
import getSmartGlocalTokenizeUrl from '@helpers/cards/getSmartGlocalTokenizeUrl';
import {validateCardExpiry, validateCardNumber} from '@helpers/cards/validateCard';

describe('Card number', () => {
  test('Format', () => {
    const data = [
      ['4242424242424242', '4242 4242 4242 4242'],
      ['371758885524003', '3717 588855 24003']
    ];

    data.forEach(([plain, formatted]) => {
      const result = formatValueByPattern(cardFormattingPatterns.cardNumber, plain);
      expect(result.value).toEqual(formatted);
    });
  });

  test('Validate', () => {
    const data: Array<[string, string | null]> = [
      ['4242424242424242', null],
      ['4242424242424241', 'invalid'],
      ['424242424242424', 'incomplete']
    ];

    data.forEach(([cardNumber, code]) => {
      const result = validateCardNumber(cardNumber);
      if(code) {
        expect(result!.code).toEqual(code);
      } else {
        expect(result).toEqual(null);
      }
    });
  });
});

describe('Expiry date', () => {
  const joiner = '/';
  const getExpiryDate = (date: Date) => `${date.getMonth()}${joiner}${date.getFullYear() % 100}`;

  test('Format', () => {
    const month = 10;
    const year = 20;

    const {value} = formatValueByPattern(cardFormattingPatterns.cardExpiry, `${month}${year}`);
    expect(value).toEqual(`${month}${joiner}${year}`);
  });

  test('Expired', () => {
    const date = new Date();
    date.setMonth(date.getMonth() - 1);
    expect(validateCardExpiry(getExpiryDate(date))).toBeTruthy();
  });

  test('Nonexpired', () => {
    const date = new Date();
    date.setFullYear(date.getFullYear() + 1);
    expect(validateCardExpiry(getExpiryDate(date))).toEqual(null);
  });
});

describe('Smart Glocal tokenize URL', () => {
  const OWN = 'https://tgb.smart-glocal.com/cds/v1/tokenize/card';

  test('takes the form\'s endpoint on a Smart Glocal host', () => {
    const url = 'https://tgb-stage.smart-glocal.com/cds/v1/tokenize/card';
    expect(getSmartGlocalTokenizeUrl(url)).toEqual(url);
  });

  test('sends the card nowhere else', () => {
    [
      'https://attacker.example/?.smart-glocal.com/cds/v1/tokenize/card',
      'https://attacker.example/#.smart-glocal.com/cds/v1/tokenize/card',
      'https://smart-glocal.com.attacker.example/x.smart-glocal.com/cds/v1/tokenize/card',
      'https://user@tgb.smart-glocal.com/cds/v1/tokenize/card',
      'https://tgb.smart-glocal.com:8443/cds/v1/tokenize/card',
      'https://tgb.smart-glocal.com/cds/v1/tokenize/card?next=1',
      'https://tgb.smart-glocal.com/other/cds/v1/tokenize/card',
      'http://tgb.smart-glocal.com/cds/v1/tokenize/card',
      'https://smart-glocal.com/cds/v1/tokenize/card',
      'not a url',
      undefined,
      42
    ].forEach((url) => {
      expect(getSmartGlocalTokenizeUrl(url)).toEqual(OWN);
    });
  });

  test('a test invoice goes to the playground', () => {
    expect(getSmartGlocalTokenizeUrl(undefined, true)).toEqual('https://tgb-playground.smart-glocal.com/cds/v1/tokenize/card');
  });
});

describe('Postal code', () => {
  const format = (country: string, value: string) => {
    return formatValueByPattern(cardFormattingPatterns.postalCodeFromCountry.bind(null, country), value, {}, true);
  };

  test.each([
    ['GB', 'SW1A 1AA'],
    ['NL', '1012 AB'],
    ['PT', '1000-001'],
    ['DE', '10115'],
    ['US', '94107']
  ])('of %s is taken as it is written: %s', (country, value) => {
    expect(format(country, value)).toMatchObject({value, autocorrectComplete: true});
  });

  test('keeps its letters as they are typed, ten characters at most', () => {
    expect(format('GB', 'sw1a 1aa').value).toBe('sw1a 1aa');
    expect(format('IR', '12345-67890').value).toBe('12345-6789');
  });

  test('is taken with the digits of any keyboard', () => {
    expect(format('JP', '１５０-０００１').value).toBe('150-0001');
    expect(format('SA', '١٢٣٤٥').value).toBe('12345');
  });

  test('is digits alone in the US', () => {
    expect(format('US', 'a94107').value).toBe('94107');
  });

  test('is asked for only where there is one', () => {
    expect(format('GB', '').autocorrectComplete).toBeFalsy();
    expect(format('GB', ' - ').autocorrectComplete).toBeFalsy();
    expect(format('GB', ' SW1A').value).toBe('SW1A');
    expect(format('HK', '').autocorrectComplete).toBeTruthy();
  });
});
