import autoFillGridHeight from '@components/emoticonsDropdown/gridHeight';

describe('autoFillGridHeight', () => {
  it('fits as many in a row as auto-fill does', () => {
    expect(autoFillGridHeight(378, 32, 42, 6, 6)).toBe(4 * 42 + 3 * 6);
    expect(autoFillGridHeight(377, 32, 42, 6, 6)).toBe(5 * 42 + 4 * 6);
    expect(autoFillGridHeight(318, 15, 42, 4, 0)).toBe(3 * 42);
  });

  it('is nothing for no items', () => {
    expect(autoFillGridHeight(378, 0, 42, 6, 6)).toBe(0);
  });
});
