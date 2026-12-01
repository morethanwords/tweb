import fixFirefoxSvg from '@helpers/fixFirefoxSvg';

// A pattern's file is unpacked within a size limit and then given the width and height of its viewBox for Firefox:
// what comes out is the file with those two attributes and nothing more, whatever its viewBox holds.
describe('fixFirefoxSvg', () => {
  it('gives the picture the size of its viewBox', () => {
    expect(fixFirefoxSvg('<?xml version="1.0"?><svg viewBox="0 0 1440 2960"><path d="M0 0h1v1z"/></svg>'))
    .toBe('<svg viewBox="0 0 1440 2960" width="1440" height="2960"><path d="M0 0h1v1z"/></svg>');
  });

  it('takes the viewBox as text, not as a replacement pattern', () => {
    const rest = '<path d="M0 0h1v1z"/>'.repeat(500) + '</svg>';
    const width = '$\''.repeat(50);
    const height = '$`$&$$1';
    const expected = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${rest}`;
    const result = fixFirefoxSvg(`<svg viewBox="0 0 ${width} ${height}">${rest}`);
    expect(result.length).toBe(expected.length);
    expect(result).toBe(expected);
  });
});
