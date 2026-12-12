import stringMiddleOverflow from '@helpers/string/stringMiddleOverflow';

describe('stringMiddleOverflow', () => {
  test('returns the string unchanged when it fits within maxLength', () => {
    expect(stringMiddleOverflow('short', 18)).toBe('short');
    expect(stringMiddleOverflow('exactlyten', 10)).toBe('exactlyten');
    expect(stringMiddleOverflow('', 5)).toBe('');
  });

  test('keeps a head, the ellipsis, and a tail of the original', () => {
    const result = stringMiddleOverflow('0123456789', 8);
    expect(result).toContain('...');
    expect(result.startsWith('0')).toBe(true);
    expect(result.endsWith('9')).toBe(true);
  });

  test('never exceeds maxLength for any overflowing input', () => {
    const inputs = [
      'abcdefgh',
      'abcdefg',
      'abcdefghij',
      '0123456789',
      'a'.repeat(20),
      '123456789012345678901',
      'x'.repeat(100)
    ];

    for(const input of inputs) {
      for(const maxLength of [6, 8, 10, 18, 26]) {
        const result = stringMiddleOverflow(input, maxLength);
        expect(result.length).toBeLessThanOrEqual(maxLength);
      }
    }
  });

  test('shortened result is never longer than the original (maxLength 18, the production value)', () => {
    for(let len = 19; len <= 40; ++len) {
      const input = 'q'.repeat(len);
      const result = stringMiddleOverflow(input, 18);
      expect(result.length).toBeLessThanOrEqual(18);
      expect(result.length).toBeLessThan(input.length);
    }
  });
});
